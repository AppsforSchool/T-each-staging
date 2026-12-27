import { useSync } from '@tldraw/sync'
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
	atom,
	computed,
	createUserId,
	DefaultPageMenu,
	type Editor,
	PageRecordType,
	type TLAssetStore,
	type TLComponents,
	type TLUserPreferences,
	type TLUserStore,
	Tldraw,
	UserRecordType,
	useEditor,
	useTldrawCurrentUser,
	useValue,
} from 'tldraw'
import 'tldraw/tldraw.css'
import { LIMITS } from '../../shared/limits'
import { apiFetch } from '../api'
import { useAuth } from '../auth'
import { guestFetch } from '../lib/guestApi'
import { useViewOnly } from '../lib/viewAs'
import { API_BASE, TLDRAW_LICENSE_KEY } from '../config'
import { db } from '../firebase'
import { AppDialog } from '../lib/appDialog'
import { prepareImage } from '../lib/image'
import { useUser } from '../lib/users'

// カーソルの色は、サイトの配色に合わせる。依頼した側＝メインカラー（青緑）、依頼された側＝アクセントカラー（藍色）。
// （styles.css の --primary と --accent と、同じ色）
const CURSOR_COLOR = { requester: '#1e9e8f', tutor: '#5b6ee8' } as const
export type BoardRole = keyof typeof CURSOR_COLOR
/** 'guest-requests'：未ログインの人からの依頼（承諾後のボード）。受け取った人は、この種類で開く */
export type BoardScope = 'sessions' | 'rooms' | 'boards' | 'guest-requests'

/** 名前を読み込んでから、ボードを開く（接続したあとに、名前が変わって、つなぎ直しになるのを避ける） */
export function Board({
	sessionId,
	role,
	scope = 'sessions',
	color,
	onReady,
}: {
	/** セッションのID（scope が 'rooms' のときは、ルームのID） */
	sessionId: string
	role?: BoardRole
	scope?: BoardScope
	/** カーソルの色。指定がなければ、role から決める */
	color?: string
	/** ボードの同期が、つながった（またはエラーになった）ときに、1回呼ばれる。読み込みの進みの表示に使う */
	onReady?: () => void
}) {
	const { userId } = useAuth()
	const me = useUser(userId)
	if (!userId || !me)
		return (
			<div className="board-wrap">
				<p className="muted" style={{ padding: 16 }}>
					読み込み中…
				</p>
			</div>
		)
	return (
		<BoardInner
			sessionId={sessionId}
			userId={userId}
			userName={me.name}
			cursorColor={color ?? CURSOR_COLOR[role ?? 'requester']}
			scope={scope}
			onReady={onReady}
		/>
	)
}

// ★ ボードの設定（ダークモード・言語・スナップなど）の保存。
//   T-eachは、tldrawの利用者設定を、自分で管理している（名前と色を、アプリ側で決めるため）。その状態は、画面を閉じると消えてしまうので、
//   変更のたびに、ブラウザ（localStorage）に保存し、次に開くときに、復元する。
//   保存するのは、利用者が変えられる設定だけ。id・名前・色は、アプリ側で決めるので、保存しない（名前はプロフィール、色は役割から決まる）。
//   保存先は、この端末のこのブラウザ。同じブラウザなら、どのボードを開いても、同じ設定になる。
const PREFS_KEY = 'teach_tldraw_prefs_v1'
const PREF_FIELDS = {
	locale: 'string',
	animationSpeed: 'number',
	edgeScrollSpeed: 'number',
	colorScheme: 'string',
	inputMode: 'string',
	areKeyboardShortcutsEnabled: 'boolean',
	isSnapMode: 'boolean',
	isWrapMode: 'boolean',
	isDynamicSizeMode: 'boolean',
	isPasteAtCursorMode: 'boolean',
	enhancedA11yMode: 'boolean',
	isZoomDirectionInverted: 'boolean',
} as const

/** 設定のうち、保存する項目だけを取り出す（型が合わない値は、捨てる） */
function pickPrefs(src: unknown): Partial<TLUserPreferences> {
	const out: Record<string, unknown> = {}
	if (src && typeof src === 'object') {
		for (const [k, t] of Object.entries(PREF_FIELDS)) {
			const v = (src as Record<string, unknown>)[k]
			if (typeof v === t) out[k] = v
		}
	}
	return out as Partial<TLUserPreferences>
}

function loadSavedPrefs(): Partial<TLUserPreferences> {
	try {
		return pickPrefs(JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null'))
	} catch {
		return {} // 保存領域が使えない・壊れているときは、初期値のまま
	}
}

function savePrefs(prefs: TLUserPreferences) {
	try {
		localStorage.setItem(PREFS_KEY, JSON.stringify(pickPrefs(prefs)))
	} catch {
		// 保存領域が使えない端末では、保存できない（その回の間だけ、有効）
	}
}

/** 「コンテンツにもどる」と同じ大きさに合わせる（いま開いているページの図形が、すべて収まる大きさ。拡大は100%まで）。図形がなければ、何もしない。
 *  ボードを開いたときと、ページを切り替えるたびに、実行する。 */
function fitToContent(editor: Editor) {
	const bounds = editor.getCurrentPageBounds()
	if (bounds) editor.zoomToBounds(bounds, { targetZoom: 1, immediate: true })
}

// ★ 最後に開いていたページの記憶（この端末のこのブラウザだけ）。
//   ボードごと（種類＋ボードのID）に、最後に開いていたページのIDを、localStorage の1つのキーにまとめて保存する。
//   ボードを開いたとき、そのページがまだあれば、そのページを開く。なくなっていれば、何もしない（最初のページのまま）。
//   記憶は、新しく使ったボードから最大200件まで残し、古いものから消える。
const LAST_PAGE_KEY = 'teach_tldraw_last_page_v1'
const LAST_PAGE_MAX = 200

function readLastPages(): Record<string, string> {
	try {
		const raw = JSON.parse(localStorage.getItem(LAST_PAGE_KEY) ?? 'null') as unknown
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
		const out: Record<string, string> = {}
		for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') out[k] = v
		return out
	} catch {
		return {}
	}
}

function saveLastPage(boardKey: string, pageId: string) {
	try {
		const map = readLastPages()
		delete map[boardKey] // 入れ直して、「新しく使った順」にする
		map[boardKey] = pageId
		const entries = Object.entries(map)
		localStorage.setItem(LAST_PAGE_KEY, JSON.stringify(Object.fromEntries(entries.slice(-LAST_PAGE_MAX))))
	} catch {
		// 保存領域が使えない端末では、記憶できない
	}
}

// ★ ページメニューの「一覧の高さ」の問題への対策（tldraw 5.5.2）
//   tldrawは、一覧と「新しいページ」ボタンの間の線をドラッグして決めた高さを、ブラウザ（localStorage の tldraw_page_menu_list_height）に保存する。
//   保存された高さより、ページが増えると、新しいページが一覧の下に隠れる（スクロールバーも見えない）。保存は、同じサイトのすべてのボードで共通。
//   そのため、ページの数が変わるたびに、保存された高さを消して、メニューを作り直す＝高さを自動調整に戻す。
//   （ボードを開いた直後にも、一度、消える。手動で調整した高さは、ページの数が変わるまで、保たれる）
const PAGE_MENU_HEIGHT_KEY = 'tldraw_page_menu_list_height'

function AutoFitPageMenu() {
	const editor = useEditor()
	const pageCount = useValue('pageCount', () => editor.getPages().length, [editor])
	useMemo(() => {
		try {
			localStorage.removeItem(PAGE_MENU_HEIGHT_KEY)
		} catch {
			// 保存領域が使えない端末では、何もしない
		}
	}, [pageCount])
	return <DefaultPageMenu key={pageCount} />
}
const tldrawComponents: TLComponents = { PageMenu: AutoFitPageMenu }

/**
 * セッションのボード（tldraw sync）。
 * ・接続のたびに（再接続も含めて）、Workerから短命のトークンを取り直す。権限は、トークンの中身でサーバーが決める。
 * ・画像の追加は、端末側で縮小してから、Worker経由でImgBBにアップロードする（1セッション15枚まで）。
 * ・編集があったら、最終更新時刻を、1時間に1回まで書き込む（自動終了の基準）。
 */
function BoardInner({
	sessionId,
	userId,
	userName,
	cursorColor,
	scope,
	getToken,
	uploadImage,
	onReady,
}: {
	sessionId: string
	userId: string
	userName: string
	cursorColor: string
	scope: BoardScope
	/** 指定すると、トークンの取得を、これに置き換える（ログインしていない人の、ボード用） */
	getToken?: (() => Promise<string>) | undefined
	/** 指定すると、画像のアップロードを、これに置き換える（URLを返す） */
	uploadImage?: ((file: File) => Promise<string>) | undefined
	onReady?: () => void
}) {
	const getUri = useCallback(async () => {
		const token = getToken ? await getToken() : (await apiFetch<{ token: string }>(`/api/${scope}/${sessionId}/board-token`, { method: 'POST' })).token
		const wsBase = API_BASE.replace(/^http/, 'ws') // https → wss、http → ws
		return `${wsBase}/api/board/${sessionId}/connect?token=${encodeURIComponent(token)}`
	}, [sessionId, scope, getToken])

	const assets = useMemo<TLAssetStore>(
		() => ({
			upload: async (_asset, file) => {
				try {
					const prepared = await prepareImage(file as File)
					if (uploadImage) return { src: await uploadImage(prepared) }
					const fd = new FormData()
					fd.append('file', prepared)
					const r = await apiFetch<{ url: string }>(`/api/${scope}/${sessionId}/images`, { method: 'POST', body: fd })
					return { src: r.url }
				} catch (e) {
					void AppDialog.alert(e instanceof Error ? e.message : '画像を追加できませんでした')
					throw e
				}
			},
			resolve: (asset) => asset.props.src,
		}),
		[sessionId, scope, uploadImage]
	)

	// カーソルに出す名前と色。tldraw v5 では、useSync に「users（現在の利用者を返す仕組み）」を渡す。
	// 利用者設定（画面のメニュー）と、同期で他の人に送る情報を、同じものにしておく。
	const [userPreferences, setUserPreferencesState] = useState<TLUserPreferences>(() => ({
		locale: 'ja',
		...loadSavedPrefs(), // 前に変えた設定（保存されていれば）
		id: userId, // id・名前・色は、アプリ側で決める
		name: userName,
		color: cursorColor,
	}))
	// tldrawの画面で設定が変えられたら、状態を更新して、保存する（tldrawに渡す関数は、変わらないようにしておく）
	const setUserPreferences = useCallback((prefs: TLUserPreferences) => {
		setUserPreferencesState(prefs)
		savePrefs(prefs)
	}, [])
	const userPrefsAtom = useRef(atom('userPrefs', userPreferences)).current
	useEffect(() => {
		userPrefsAtom.set(userPreferences)
	}, [userPreferences, userPrefsAtom])

	const users: TLUserStore = useMemo(() => {
		const currentUser = computed('currentUser', () => {
			const p = userPrefsAtom.get()
			return UserRecordType.create({ id: createUserId(p.id), name: p.name ?? '', color: p.color ?? '' })
		})
		return { currentUser }
	}, [userPrefsAtom])

	const user = useTldrawCurrentUser({ userPreferences, setUserPreferences })
	// 管理者が、他のアカウントとして閲覧している間は、管理者の接続（カーソル・名前）を、ボードの上に、出さない（null＝現在地を、送らない）
	const viewOnly = useViewOnly()
	const store = useSync({ uri: getUri, assets, users, ...(viewOnly ? { getUserPresence: () => null } : {}) })

	// 同期がつながった（または失敗した）ことを、1回だけ知らせる
	const notified = useRef(false)
	useEffect(() => {
		if (notified.current || (store.status !== 'synced-remote' && store.status !== 'error')) return
		notified.current = true
		onReady?.()
	}, [store.status, onReady])

	// 編集があったら、最終更新時刻を書く（読み取り専用のときは、書かない）
	const lastWrite = useRef(0)
	const onMount = useCallback(
		(editor: Editor) => {
			// 最後に開いていたページを、復元する（なくなっていれば、最初のページのまま）。そのあと、ページが切り替わるたびに、記憶する
			const boardKey = `${scope}:${sessionId}`
			const savedPage = readLastPages()[boardKey]
			if (savedPage && PageRecordType.isId(savedPage) && savedPage !== editor.getCurrentPageId() && editor.getPage(savedPage)) {
				editor.setCurrentPage(savedPage)
			}
			// 開いたときの表示の大きさ：「コンテンツにもどる」と同じ（ページ内の図形が、すべて収まる大きさ。拡大は100%まで）
			fitToContent(editor)

			let lastPageId: string = editor.getCurrentPageId()
			const stopPage = editor.store.listen(
				() => {
					const id = editor.getCurrentPageId()
					if (id === lastPageId) return
					lastPageId = id
					saveLastPage(boardKey, id)
					// ページを切り替えたときも、そのページの図形が収まる大きさに合わせる（切り替えが落ち着いてから実行する）
					editor.timers.requestAnimationFrame(() => {
						if (!editor.isDisposed && editor.getCurrentPageId() === id) fitToContent(editor)
					})
				},
				{ scope: 'session' }
			)

			const stopActivity = editor.store.listen(
				() => {
					if (editor.getIsReadonly() || scope === 'guest-requests') return // 未ログインの依頼のボードは、最終更新時刻の記録はしない
					const now = Date.now()
					if (now - lastWrite.current < LIMITS.activityWriteIntervalMs) return
					lastWrite.current = now
					updateDoc(doc(db, scope === 'rooms' ? 'teach_rooms' : scope === 'boards' ? 'teach_boards' : 'teach_sessions', sessionId), { lastActivityAt: serverTimestamp() }).catch(() => {})
				},
				{ source: 'user', scope: 'document' }
			)

			return () => {
				stopPage()
				stopActivity()
			}
		},
		[sessionId, scope]
	)

	return (
		<div className="board-wrap">
			<Tldraw store={store} user={user} licenseKey={TLDRAW_LICENSE_KEY} onMount={onMount} components={tldrawComponents} />
			{/* ボードの内容が届くまで（つながるまで）は、ボードの上に「読み込み中…」を出す */}
			{store.status === 'loading' && (
				<div className="board-status" role="status">
					<span className="board-spinner" aria-hidden="true" />
					<p>ボードを読み込み中…</p>
				</div>
			)}
			{store.status === 'error' && (
				<div className="board-status" role="alert">
					<p>ボードにつながりませんでした。</p>
					<p className="muted">通信を確認して、ページを再読み込みしてください。</p>
				</div>
			)}
		</div>
	)
}

/** 未ログインの人が使う、ボード（承諾された依頼のボード）。ログインなしで、合言葉（key）でつなぐ。 */
export function GuestBoard({ requestId, requestKey, name, color, onReady }: { requestId: string; requestKey: string; name: string; color: string; onReady?: () => void }) {
	const getToken = useCallback(
		async () =>
			(
				await guestFetch<{ token: string }>('/api/guest/board-token', {
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ id: requestId, key: requestKey }),
				})
			).token,
		[requestId, requestKey]
	)
	const uploadImage = useCallback(
		async (file: File) => {
			const fd = new FormData()
			fd.append('id', requestId)
			fd.append('key', requestKey)
			fd.append('file', file)
			return (await guestFetch<{ url: string }>('/api/guest/board-images', { body: fd })).url
		},
		[requestId, requestKey]
	)
	return <BoardInner sessionId={requestId} userId={`guest-${requestId.slice(0, 8)}`} userName={name} cursorColor={color} scope="guest-requests" getToken={getToken} uploadImage={uploadImage} onReady={onReady} />
}
