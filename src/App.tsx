import type { ReactNode } from 'react'
import { useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth'
import { Home } from './pages/Home'
import { CallOverlay } from './components/CallOverlay'
import { GroupCallToast } from './components/GroupCallUi'
import { ContinueAccountModal, GuestEntryModal, GuestNoticeModal } from './components/EntryModals'
import { LoginModal } from './components/LoginModal'
import { TourOverlay } from './components/TourOverlay'
import { LoadingOverlay } from './components/LoadingOverlay'
import { AppDialogHost } from './lib/appDialog'
import { ProfileViewerHost } from './lib/profileViewer'
import { hasContinued } from './lib/entry'
import { useRecordTeachOpened } from './lib/teachOpened'
import { useNoticeAlerts } from './lib/notices'
import { useLoadGuestPref } from './lib/guestPref'
import { GuestPrefModal } from './components/GuestPrefModal'
import { GuestRequestModal, GuestStatusModal } from './components/GuestRequestModals'
import { loadSavedGuestRequests } from './lib/guestApi'
import { GuestBoardPage } from './pages/GuestBoardPage'
import { GuestSessionPage } from './pages/GuestSessionPage'
import { TrialBoard } from './pages/TrialBoard'
import { BoardPage } from './pages/BoardPage'
import { MemoPage } from './pages/MemoPage'
import { RoomPage } from './pages/RoomPage'
import { SessionPage } from './pages/SessionPage'

function RequireAuth({ children }: { children: ReactNode }) {
	const { user } = useAuth()
	return user ? <>{children}</> : <Navigate to="/" replace />
}

/** 記録だけを行う（ログイン済みで、確認が済んだあとにだけ、置く） */
function Recorder() {
	useRecordTeachOpened()
	useNoticeAlerts() // 管理者からのお知らせを、アラートで出す（一度だけ）
	useLoadGuestPref() // 「未ログインの人からの依頼を受け付けるか」の設定を、読み込む
	return <GuestPrefModal /> // まだ選んでいない人にだけ、初回の質問を出す
}

/**
 * 未ログインのときの入口。
 *   ・最初（ログアウトした直後も）：「ようこそ」（アカウントなしで利用する／ログイン）
 *   ・ログインは、モーダルで行う。「×」を押すと、開く前の画面に戻る
 *     （「ようこそ」から開いたなら「ようこそ」、試し利用の画面から開いたなら、その試し利用の画面）
 */
function GuestFlow() {
	const [stage, setStage] = useState<'ask' | 'notice' | 'board' | 'request' | 'status' | 'guestboard'>('ask')
	const [loginOpen, setLoginOpen] = useState(false)
	const [boardRequestId, setBoardRequestId] = useState<string | null>(null) // ボードを開く依頼

	return (
		<>
			{stage === 'board' ? <TrialBoard onLogin={() => setLoginOpen(true)} /> : stage === 'guestboard' && boardRequestId ? <GuestBoardPage requestId={boardRequestId} onBack={() => setStage('status')} onLogin={() => setLoginOpen(true)} /> : <div className="entry-bg" />}
			{!loginOpen && stage === 'ask' && (
				<GuestEntryModal
					onGuest={() => setStage('notice')}
					onLogin={() => setLoginOpen(true)}
					onRequest={() => setStage('request')}
					onStatus={loadSavedGuestRequests().length > 0 ? () => setStage('status') : undefined}
				/>
			)}
			{!loginOpen && stage === 'request' && <GuestRequestModal onClose={() => setStage('ask')} onSent={() => setStage('status')} />}
			{!loginOpen && stage === 'status' && <GuestStatusModal onClose={() => setStage('ask')} onNew={() => setStage('request')} onOpenBoard={(id) => {
					setBoardRequestId(id)
					setStage('guestboard')
				}} />}
			{!loginOpen && stage === 'notice' && <GuestNoticeModal onStart={() => setStage('board')} />}
			{loginOpen && <LoginModal onClose={() => setLoginOpen(false)} />}
		</>
	)
}

export function App() {
	const { user, userId, loading } = useAuth()
	const [, setConfirmedTick] = useState(0)
	if (loading) return <LoadingOverlay text="Firebaseに接続しています｡" percent={10} ceiling={25} />

	// 未ログイン：アカウントなしで試すか、ログインするか（ログインは、モーダルで行う）
	if (!user) return <GuestFlow />

	// ログイン済みで、この端末で初めて：「このアカウントで続ける」の確認
	if (user && userId && !hasContinued(userId))
		return (
			<>
				<div className="entry-bg" />
				<ContinueAccountModal userId={userId} onContinue={() => setConfirmedTick((n) => n + 1)} />
			</>
		)

	return (
		<>
			{user && <Recorder />}
			{user && <CallOverlay />}
			{user && <GroupCallToast />}
		<Routes>
			<Route path="/" element={<RequireAuth><Home /></RequireAuth>} />
			<Route path="/s/:id" element={<RequireAuth><SessionPage /></RequireAuth>} />
			<Route path="/g/:id" element={<RequireAuth><GuestSessionPage /></RequireAuth>} />
			<Route path="/memo" element={<RequireAuth><MemoPage /></RequireAuth>} />
			<Route path="/b/:id" element={<RequireAuth><BoardPage /></RequireAuth>} />
			<Route path="/r/:id" element={<RequireAuth><RoomPage /></RequireAuth>} />
			<Route path="*" element={<Navigate to="/" replace />} />
		</Routes>
			{/* モーダルより手前に出すため、ルートよりあとに置く */}
			<ProfileViewerHost />
			<TourOverlay />
			<AppDialogHost />
		</>
	)
}
