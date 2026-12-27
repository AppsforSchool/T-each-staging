// グループ通話の管理。アプリ全体で1つだけ持つ（画面を移動しても、通話が切れないように）。1対1の通話（CallContext）とは、別に動く。
//   ・全員が、全員と、直接つなぐ（音声のみ）。1人あたり、最大5本の接続。
//   ・通話の状態の変更（開始・参加・退出・生存通知）は、すべてWorker経由。参加者の増減は、ルームの文書の call を購読して知る。
//   ・つなぎ方：あとから入った人が、すでにいる人に、offerを送る（入った順が同じなら、joinIdの大きい方）。
//   ・接続情報（SDP・ICE候補）は、teach_rooms/{roomId}/signals に直接書く。1組ごとに、別の callId（通話ID＋2人のjoinId）を使う。
//   ・入り直した人は、joinId が新しくなる。古い接続情報とは、混ざらない。
import type { Timestamp } from 'firebase/firestore'
import { doc, onSnapshot } from 'firebase/firestore'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { LIMITS } from '../../shared/limits'
import type { GroupCallParticipant, RoomDoc } from '../../shared/types'
import { ApiError, apiFetch } from '../api'
import { useAuth } from '../auth'
import { db } from '../firebase'
import { fetchIceServers } from './callApi'
import { CallClient, type LinkState } from './callClient'
import { getMic, micErrorMessage, useCall } from './CallContext'
import { SpeakingMonitor } from './speaking'

export type PeerLink = LinkState | 'failed'
type Participant = GroupCallParticipant<Timestamp>

type Active = { roomId: string; callId: string; joinId: string; stream: MediaStream; startedAt: number }

export type GroupCallCtx = {
	/** 自分が参加している通話（なければ null） */
	active: { roomId: string; callId: string } | null
	joining: boolean
	/** 参加者（自分を含む） */
	participants: Participant[]
	/** 相手（ユーザーID）ごとの、接続の状態 */
	links: Record<string, PeerLink>
	/** いま話している人（ユーザーID） */
	speaking: ReadonlySet<string>
	muted: boolean
	hasMic: boolean
	needUnlock: boolean
	notice: string | null
	clearNotice(): void
	start(roomId: string): Promise<void>
	join(roomId: string): Promise<void>
	leave(): Promise<void>
	toggleMute(): void
	unlock(): void
}

const Ctx = createContext<GroupCallCtx | null>(null)

const FALLBACK_ICE: RTCIceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }]
const GRACE_MS = 8000 // 入った直後は、文書の更新が届くまで、少し時間がかかる

const post = (roomId: string, action: 'start' | 'join' | 'leave' | 'ping' | 'mute', body: object = {}) =>
	apiFetch<{ ok: boolean; callId?: string; joinId?: string; inCall?: boolean }>(`/api/rooms/${roomId}/call/${action}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	})

export function GroupCallProvider({ children }: { children: ReactNode }) {
	const { userId } = useAuth()
	const one = useCall()
	const [active, setActive] = useState<Active | null>(null)
	const [joining, setJoining] = useState(false)
	const [participants, setParticipants] = useState<Participant[]>([])
	const [links, setLinks] = useState<Record<string, PeerLink>>({})
	const [muted, setMuted] = useState(false)
	const [needUnlock, setNeedUnlock] = useState(false)
	const [notice, setNotice] = useState<string | null>(null)
	const clients = useRef(new Map<string, CallClient>()) // 相手の joinId → 接続
	const activeRef = useRef<Active | null>(null)
	const iceRef = useRef<RTCIceServer[]>(FALLBACK_ICE)
	const [speakingJoinIds, setSpeakingJoinIds] = useState<ReadonlySet<string>>(new Set()) // 測定は、参加ごとのID（joinId）で行う
	const monitorRef = useRef<SpeakingMonitor | null>(null)
	const getMonitor = () => (monitorRef.current ??= new SpeakingMonitor(setSpeakingJoinIds))
	const mutedRef = useRef(false) // 生存の通知に、ミュートの状態を添えるため
	useEffect(() => {
		mutedRef.current = muted
	}, [muted])

	/** 後片付け（接続を閉じ、マイクを止める）。message があれば、画面に知らせる */
	const teardown = useCallback((message?: string) => {
		clients.current.forEach((c) => c.close())
		clients.current.clear()
		monitorRef.current?.close()
		monitorRef.current = null
		setSpeakingJoinIds(new Set())
		activeRef.current?.stream.getTracks().forEach((t) => t.stop())
		activeRef.current = null
		setActive(null)
		setParticipants([])
		setLinks({})
		setMuted(false)
		setNeedUnlock(false)
		if (message) setNotice(message)
	}, [])

	const begin = useCallback(
		async (roomId: string, action: 'start' | 'join') => {
			if (!userId || activeRef.current || joining) return
			if (one.phase !== 'idle') {
				setNotice('1対1の通話中です。先に、その通話を終えてください')
				return
			}
			setJoining(true)
			setNotice(null)
			let stream: MediaStream | null = null
			try {
				stream = await getMic()
				iceRef.current = await fetchIceServers().then((r) => r.iceServers).catch(() => FALLBACK_ICE)
				const r = await post(roomId, action)
				if (!r.callId || !r.joinId) throw new Error('bad response')
				const a: Active = { roomId, callId: r.callId, joinId: r.joinId, stream, startedAt: Date.now() }
				activeRef.current = a
				getMonitor().watch(r.joinId, stream) // 自分の声
				setActive(a)
			} catch (e) {
				stream?.getTracks().forEach((t) => t.stop())
				setNotice(e instanceof ApiError ? e.message : micErrorMessage(e))
			} finally {
				setJoining(false)
			}
		},
		[userId, joining, one.phase]
	)

	// ---- ルームの文書を購読して、参加者の増減に合わせて、接続を整える ----
	useEffect(() => {
		if (!active || !userId) return
		const a = active
		return onSnapshot(
			doc(db, 'teach_rooms', a.roomId),
			(snap) => {
				if (activeRef.current !== a) return
				const call = (snap.data() as RoomDoc<Timestamp> | undefined)?.call
				const parts = call && !call.endedAt && call.id === a.callId ? call.participants : []
				setParticipants(parts)
				const mine = parts.find((p) => p.joinId === a.joinId)
				if (!mine) {
					if (Date.now() - a.startedAt > GRACE_MS) teardown('通話から外れました（接続が長く途切れたため）')
					return
				}
				const others = parts.filter((p) => p.joinId !== a.joinId)
				const keep = new Set(others.map((p) => p.joinId))
				for (const [jid, c] of clients.current) {
					if (!keep.has(jid)) {
						c.close()
						clients.current.delete(jid)
						monitorRef.current?.unwatch(jid)
					}
				}
				for (const p of others) {
					if (clients.current.has(p.joinId)) continue
					const mineLater = mine.joinedAt.toMillis() !== p.joinedAt.toMillis() ? mine.joinedAt.toMillis() > p.joinedAt.toMillis() : mine.joinId > p.joinId
					const pairId = `${a.callId}~${[a.joinId, p.joinId].sort().join('~')}`
					clients.current.set(
						p.joinId,
						new CallClient({
							parent: 'teach_rooms',
							sessionId: a.roomId,
							callId: pairId,
							extra: { groupCallId: a.callId },
							me: userId,
							partnerId: p.userId,
							offerer: mineLater,
							iceServers: iceRef.current,
							localStream: a.stream,
							ownsStream: false,
							onLink: (s) => setLinks((l) => ({ ...l, [p.userId]: s })),
							onFailed: () => setLinks((l) => ({ ...l, [p.userId]: 'failed' })),
							onNeedUnlock: () => setNeedUnlock(true),
							onRemoteStream: (s) => getMonitor().watch(p.joinId, s), // 相手の声
						})
					)
					setLinks((l) => ({ ...l, [p.userId]: 'connecting' }))
				}
				// いなくなった人の、接続状態を消す
				const ids = new Set(others.map((p) => p.userId))
				setLinks((l) => Object.fromEntries(Object.entries(l).filter(([k]) => ids.has(k))))
			},
			(e) => console.warn('group call watcher error', e)
		)
	}, [active, userId, teardown])

	// ---- 生存の通知（30秒おき） ----
	useEffect(() => {
		if (!active) return
		const a = active
		const t = setInterval(async () => {
			try {
				const r = await post(a.roomId, 'ping', { muted: mutedRef.current })
				if (r.inCall === false && activeRef.current === a && Date.now() - a.startedAt > GRACE_MS) teardown('通話から外れました（接続が長く途切れたため）')
			} catch {
				// 通信できないときは、次の機会に回す（90秒止まるまでは、通話に残れる）
			}
		}, LIMITS.callPingSeconds * 1000)
		return () => clearInterval(t)
	}, [active, teardown])

	// ---- ミュート（自分のマイクを止め、ほかの参加者の画面にも、ミュートの表示が出るように、Workerへ知らせる） ----
	useEffect(() => {
		active?.stream.getAudioTracks().forEach((t) => (t.enabled = !muted))
	}, [active, muted])
	const activeJoinId = active?.joinId ?? null
	useEffect(() => {
		const a = activeRef.current
		if (!a || !activeJoinId) return
		post(a.roomId, 'mute', { muted }).catch(() => {})
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [activeJoinId, muted])

	// ログアウトなどで、利用者が変わったら、通話を閉じる
	useEffect(() => {
		if (!userId) teardown()
	}, [userId, teardown])

	const leave = useCallback(async () => {
		const a = activeRef.current
		if (!a) return
		teardown()
		try {
			await post(a.roomId, 'leave')
		} catch {
			// 通信できなくても、画面側は閉じた。Workerが、生存の通知が止まった参加者を、取り除く
		}
	}, [teardown])

	// 測定は、参加ごとのID（joinId）で行うので、画面で使いやすいように、ユーザーIDに直す
	const speaking = useMemo(() => new Set(participants.filter((p) => speakingJoinIds.has(p.joinId)).map((p) => p.userId)), [participants, speakingJoinIds])

	const value: GroupCallCtx = {
		active: active ? { roomId: active.roomId, callId: active.callId } : null,
		joining,
		participants,
		links,
		speaking,
		muted,
		hasMic: !!active && active.stream.getAudioTracks().length > 0,
		needUnlock,
		notice,
		clearNotice: () => setNotice(null),
		start: (roomId) => begin(roomId, 'start'),
		join: (roomId) => begin(roomId, 'join'),
		leave,
		toggleMute: () => setMuted((m) => !m),
		unlock: () => {
			clients.current.forEach((c) => c.unlock())
			monitorRef.current?.resume()
			setNeedUnlock(false)
		},
	}
	return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useGroupCall(): GroupCallCtx {
	const v = useContext(Ctx)
	if (!v) throw new Error('GroupCallProvider is missing')
	return v
}
