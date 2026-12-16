import { useSync } from '@tldraw/sync'
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
	atom,
	computed,
	createUserId,
	type Editor,
	type TLAssetStore,
	type TLUserPreferences,
	type TLUserStore,
	Tldraw,
	UserRecordType,
	useTldrawCurrentUser,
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
	const [userPreferences, setUserPreferences] = useState<TLUserPreferences>(() => ({
		id: userId,
		name: userName,
		color: cursorColor,
		locale: 'ja',
	}))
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
		(editor: Editor) =>
			editor.store.listen(
				() => {
					if (editor.getIsReadonly() || scope === 'guest-requests') return // 未ログインの依頼のボードは、最終更新時刻の記録はしない
					const now = Date.now()
					if (now - lastWrite.current < LIMITS.activityWriteIntervalMs) return
					lastWrite.current = now
					updateDoc(doc(db, scope === 'rooms' ? 'teach_rooms' : scope === 'boards' ? 'teach_boards' : 'teach_sessions', sessionId), { lastActivityAt: serverTimestamp() }).catch(() => {})
				},
				{ source: 'user', scope: 'document' }
			),
		[sessionId, scope]
	)

	return (
		<div className="board-wrap">
			<Tldraw store={store} user={user} licenseKey={TLDRAW_LICENSE_KEY} onMount={onMount} />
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
