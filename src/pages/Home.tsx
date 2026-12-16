import { useEffect, useState } from 'react'
import { useEffectiveUserId, useViewOnly } from '../lib/viewAs'
import { useNavigate } from 'react-router-dom'
import { ApiError } from '../api'
import { useAuth } from '../auth'
import { Header } from '../components/Header'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { BoardsPanel } from '../components/BoardsPanel'
import { GuestRequestsSection } from '../components/GuestRequestsSection'
import { CreateBoardModal, CreateGroupModal, CreateRequestModal } from '../components/CreateModals'
import { ProfileTap } from '../components/ProfileTap'
import { SegmentedTabs } from '../components/SegmentedTabs'
import { isSessionUnread, SessionList, useSessions } from '../components/SessionList'
import { isUnread, respondToInvite, type RoomRow, typeLabel, useMyRooms, useRoomTitle } from '../lib/rooms'
import { useUser } from '../lib/users'
import { usePublicWhiteboards } from '../lib/boards'
import { usePageTour } from '../lib/tour'
import { HOME_TOUR } from '../lib/tourDefs'
import { useAllUsers } from '../lib/allUsers'

function InviteItem({ row }: { row: RoomRow }) {
	const userId = useEffectiveUserId()
	const viewOnly = useViewOnly()
	const navigate = useNavigate()
	const host = useUser(row.data.hostId)
	const title = useRoomTitle(row.data, userId)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const answer = async (accept: boolean) => {
		setBusy(true)
		setError(null)
		try {
			await respondToInvite(row.id, accept)
			if (accept) navigate(`/r/${row.id}`)
		} catch (e) {
			setError(e instanceof ApiError ? e.message : '返事を送れませんでした')
			setBusy(false)
		}
	}

	return (
		<div className="user-row">
			<div className="user-row-text" style={{ flex: 1 }}>
				<p>
					<b>{row.data.type === 'group' ? row.data.name : `${title}さんとの個人ルーム`}</b>{' '}
					<span className="badge requested">{typeLabel(row.data.type)}</span>
				</p>
				<p className="muted">
					<ProfileTap userId={row.data.hostId}>{host?.name ?? '…'}さん</ProfileTap>からの招待
				</p>
				{error && <p className="error">{error}</p>}
			</div>
			{!viewOnly && (
			<div className="actions">
				<button className="btn small" disabled={busy} onClick={() => answer(true)}>
					承認
				</button>
				<button className="btn small ghost" disabled={busy} onClick={() => answer(false)}>
					拒否
				</button>
			</div>
			)}
		</div>
	)
}

function RoomItem({ row }: { row: RoomRow }) {
	const userId = useEffectiveUserId()
	const navigate = useNavigate()
	const title = useRoomTitle(row.data, userId)
	const unread = isUnread(row.data, userId)
	const pending = row.data.invitedIds.length
	const declined = row.data.declinedIds.length
	return (
		<div className="user-row clickable" onClick={() => navigate(`/r/${row.id}`)}>
			<div className="user-row-text" style={{ flex: 1 }}>
				<p>
					<b>{title}</b> <span className="badge ended">{typeLabel(row.data.type)}</span>
					{row.data.type === 'group' && <span className="muted"> {row.data.memberIds.length}人</span>}
				</p>
				<p className="muted">
					{row.data.lastActivityAt.toDate().toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })}
					{pending > 0 && `　招待中 ${pending}人`}
					{declined > 0 && `　辞退 ${declined}人`}
				</p>
			</div>
			{unread && <span className="badge new">新着</span>}
		</div>
	)
}

type HomeTab = 'requests' | 'groups' | 'boards'
const TAB_KEY = 'teach:homeTab'
const readTab = (): HomeTab => {
	try {
		const v = localStorage.getItem(TAB_KEY)
		return v === 'groups' || v === 'boards' ? v : 'requests'
	} catch {
		return 'requests'
	}
}

// ホーム：「依頼」「グループ」「公開ホワイトボード」の3つのタブ。選んだタブは、次に開いたときも、覚えている。
//   依頼：自分の依頼・セッション（1対1）。個人とのやり取りは、「依頼」から始める。
//   グループ：グループ（ルーム）と、届いているグループの招待。
//   公開ホワイトボード：みんなの公開ホワイトボードと、自分のボードをつくる画面。
export function Home() {
	const userId = useEffectiveUserId()
	const navigate = useNavigate()
	const viewOnly = useViewOnly() // 閲覧中は、作成のボタンを出さない
	const sessions = useSessions()
	const { rooms, error: roomsError } = useMyRooms()
	// ★ 3つのタブの中身と、「依頼する」「グループをつくる」で使うユーザー一覧を、ホームを開いた時点で、すべて読んでおく
	//   （タブを切り替えたり、モーダルを開いたりするときに、読み込みを挟まないため）
	const boards = usePublicWhiteboards()
	const allUsers = useAllUsers()
	const [create, setCreate] = useState<null | 'request' | 'group' | 'board'>(null)
	const [tab, setTab] = useState<HomeTab>(readTab)
	useEffect(() => {
		try {
			localStorage.setItem(TAB_KEY, tab)
		} catch {
			// 保存できなくても、使える
		}
	}, [tab])

	// ルームは、グループだけを出す（以前の個人のルームは、出さない）
	const groups = (rooms ?? []).filter((r) => r.data.type === 'group')
	const invites = groups.filter((r) => userId && r.data.invitedIds.includes(userId))
	invites.sort((a, b) => b.data.createdAt.toMillis() - a.data.createdAt.toMillis())
	const mine = groups.filter((r) => userId && r.data.memberIds.includes(userId))
	mine.sort((a, b) => b.data.lastActivityAt.toMillis() - a.data.lastActivityAt.toMillis())

	// タブの赤い丸：依頼＝承認待ちの依頼か、新着がある／グループ＝招待か、新着がある
	const requestsBadge = (sessions.rows ?? []).some(
		(r) => (r.data.status === 'requested' && r.data.tutorId === userId) || isSessionUnread(r.data, userId)
	)
	const groupsBadge = invites.length > 0 || mine.some((r) => isUnread(r.data, userId))

	const failed = sessions.error || roomsError || boards.error || allUsers.error
	const loaded = [sessions.rows, rooms, boards.boards, allUsers.users].filter((x) => x !== null).length
	const loading = !failed && loaded < 4
	// 初めてなら、読み込みが終わってから、ホームのツアーを始める
	usePageTour(HOME_TOUR, !loading && !failed)

	return (
		<>
			<Header />
			<main className="page">
				{/* 自分のボード（1人に1枚・自分だけが見られる）。3つのタブの、上 */}
				<section className="card">
					<div className="user-row clickable" onClick={() => navigate('/memo')}>
						<div className="user-row-text" style={{ flex: 1 }}>
							<p>
								<b>自分のボード</b>
							</p>
							<p className="muted">あなただけが見られる、自由に使えるボードです</p>
						</div>
						<span className="muted">開く ›</span>
					</div>
				</section>

				<SegmentedTabs
					tourId="home-tabs"
					items={[
						{ id: 'requests', label: '依頼', badge: requestsBadge },
						{ id: 'groups', label: 'グループ', badge: groupsBadge },
						// 「\u200b」は、狭い画面で「公開」と「ホワイトボード」の間で折り返せるようにする、見えない区切り（U+200B）
						{ id: 'boards', label: '公開\u200bホワイトボード' },
					]}
					active={tab}
					onChange={setTab}
				/>

				{failed && <p className="error">読み込めませんでした。通信を確認して、再読み込みしてください。</p>}
				{loading && (
					<LoadingOverlay
						text={loaded === 0 ? '依頼・グループ・ボードを読み込んでいます｡' : `残りを読み込んでいます (${loaded}/4)｡`}
						percent={25 + loaded * 15}
						ceiling={35 + loaded * 15}
					/>
				)}

				{tab === 'requests' && (
					<>
						{!viewOnly && (
							<button className="btn create-btn" data-tour="create-btn" onClick={() => setCreate('request')}>
								＋ 依頼する
							</button>
						)}
						{!viewOnly && <GuestRequestsSection />}
						{sessions.rows && <SessionList rows={sessions.rows} />}
						{sessions.rows && sessions.rows.length === 0 && (
							<section className="card">
								<p className="muted">まだ依頼はありません。「依頼する」から相手を選んで、依頼を送れます。</p>
							</section>
						)}
					</>
				)}

				{tab === 'groups' && (
					<>
						{!viewOnly && (
							<button className="btn create-btn" data-tour="create-btn" onClick={() => setCreate('group')}>
								＋ グループをつくる
							</button>
						)}
						{invites.length > 0 && (
							<section className="card">
								<h2>グループの招待が届いています</h2>
								{invites.map((r) => (
									<InviteItem key={r.id} row={r} />
								))}
							</section>
						)}
						{mine.length > 0 && (
							<section className="card">
								<h2>
									グループ <span className="muted">{mine.length}</span>
								</h2>
								{mine.map((r) => (
									<RoomItem key={r.id} row={r} />
								))}
							</section>
						)}
						{rooms && invites.length === 0 && mine.length === 0 && (
							<section className="card">
								<p className="muted">まだグループはありません。「グループをつくる」から、始められます。</p>
							</section>
						)}
					</>
				)}

				{tab === 'boards' && (
					<>
						{!viewOnly && (
							<button className="btn create-btn" data-tour="create-btn" onClick={() => setCreate('board')}>
								＋ 公開ホワイトボードをつくる
							</button>
						)}
						<BoardsPanel boards={boards.boards} error={boards.error} />
					</>
				)}
			</main>

			{create === 'request' && <CreateRequestModal onClose={() => setCreate(null)} />}
			{create === 'group' && <CreateGroupModal onClose={() => setCreate(null)} />}
			{create === 'board' && <CreateBoardModal onClose={() => setCreate(null)} />}
		</>
	)
}
