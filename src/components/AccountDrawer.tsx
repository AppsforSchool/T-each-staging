import { useEffect, useState } from 'react'
import { ApiError, apiFetch } from '../api'
import { useAuth } from '../auth'
import type { CleanupReport } from '../../shared/types'
import { AppDialog } from '../lib/appDialog'
import { replayTour } from '../lib/tour'
import { useUser } from '../lib/users'
import { FeedbackListModal } from './FeedbackModals'
import { saveGuestPref, useGuestPref } from '../lib/guestPref'
import { NoticeListModal, NoticeSendModal, SentNoticesModal } from './NoticeModals'
import { ViewAsSection } from './ViewAsParts'
import { ProfileModal } from './ProfileModal'
import { UserListModal } from './UserListModal'

/** ヘッダー右の「アカウント情報」ボタンと、押すと右から出るパネル（他のサイトと同じ作り）。 */
export function AccountMenu() {
	const { userId, logout } = useAuth()
	const me = useUser(userId)
	const [open, setOpen] = useState(false)
	const [busy, setBusy] = useState(false)
	// プロフィールのモーダル（userId：開く人。edit：編集モードで開くか）と、ユーザー一覧のモーダル
	const [profile, setProfile] = useState<{ userId: string; edit: boolean } | null>(null)
	const [listOpen, setListOpen] = useState(false)
	const [feedbackListOpen, setFeedbackListOpen] = useState(false)
	const guestPref = useGuestPref()
	const [noticeListOpen, setNoticeListOpen] = useState(false)
	const [noticeSendOpen, setNoticeSendOpen] = useState(false)
	const [sentNoticesOpen, setSentNoticesOpen] = useState(false)

	// 管理者：自動処理を、手動で実行する。先に、対象の件数だけを確認して、実行するかを選ぶ
	const runCleanup = async () => {
		setOpen(false)
		try {
			const check = await apiFetch<CleanupReport>('/api/admin/cleanup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dryRun: true }) })
			const f = check.found
			const total = f.autoDeclined + f.autoEnded + f.deleted + f.uploadsCleaned
			const summary = `自動拒否：${f.autoDeclined}件\n自動終了：${f.autoEnded}件\n削除：${f.deleted}件\n未使用のアップロードの整理：${f.uploadsCleaned}件`
			if (total === 0) return void (await AppDialog.alert('いま、処理の対象は、ありません。\n\n' + summary))
			if (!(await AppDialog.confirm('次の処理を、実行しますか？\n\n' + summary, { danger: true, okText: '実行する' }))) return
			const r = await apiFetch<CleanupReport>('/api/admin/cleanup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dryRun: false }) })
			const d = r.done
			await AppDialog.alert(
				`実行しました。\n\n自動拒否：${d.autoDeclined}件\n自動終了：${d.autoEnded}件\n削除：${d.deleted}件\n整理：${d.uploadsCleaned}件` +
					(r.budgetExhausted ? '\n\n※ 一度に処理できる量の上限に達しました。残りは、翌日の自動処理で行います。' : '') +
					(r.errors.length ? `\n\n失敗：${r.errors.length}件\n${r.errors.slice(0, 3).join('\n')}` : '')
			)
		} catch (e) {
			await AppDialog.alert(e instanceof ApiError ? e.message : '自動処理を実行できませんでした')
		}
	}

	// Esc キーで閉じる
	useEffect(() => {
		if (!open) return
		const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
		document.addEventListener('keydown', onKey)
		return () => document.removeEventListener('keydown', onKey)
	}, [open])

	return (
		<>
			<button className="account-button" data-tour="account" onClick={() => setOpen(true)}>
				アカウント情報
			</button>

			<div className={`drawer-overlay ${open ? 'is-open' : ''}`} onClick={() => setOpen(false)} />
			<aside className={`drawer ${open ? 'is-open' : ''}`} aria-hidden={!open} aria-label="アカウント設定">
				<div className="drawer-header">
					<p>アカウント設定</p>
					<span
						className="drawer-close-button"
						role="button"
						tabIndex={0}
						aria-label="閉じる"
						onClick={() => setOpen(false)}
						onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setOpen(false)}
					>
						&times;
					</span>
				</div>
				<div className="drawer-content">
					{/* ① 誰でも使えるもの */}
					<div className="drawer-section">
						<p className="title">現在のユーザー</p>
						<p>
							ID: <strong>{userId}</strong>
						</p>
						<p>
							ユーザーネーム: <strong className={me?.isAdmin ? 'name-admin' : ''}>{me?.name ?? '取得中...'}</strong>
						</p>
						<button
							className="drawer-button"
							onClick={() => {
								setOpen(false)
								setProfile({ userId: userId!, edit: false })
							}}
						>
							プロフィールをみる
						</button>
						<button
							className="drawer-button"
							onClick={() => {
								setOpen(false)
								// パネルが閉じ終わってから、いま開いている画面の使い方を、もう一度、見せる
								setTimeout(replayTour, 400)
							}}
						>
							使い方を見る
						</button>
						<button
							className="drawer-button"
							onClick={() => {
								setOpen(false)
								setNoticeListOpen(true)
							}}
						>
							お知らせ
						</button>
						{/* 未ログインの人からの依頼を受け付けるか（読み込めない間・他のアカウントとして閲覧中は、出さない） */}
						{typeof guestPref === 'boolean' && (
							<label className="check" style={{ margin: '0.4rem 0' }}>
								<input
									type="checkbox"
									checked={guestPref}
									onChange={(e) =>
										saveGuestPref(e.target.checked).catch((err) => AppDialog.alert(err instanceof ApiError ? err.message : '保存できませんでした'))
									}
								/>
								<span>未ログインの人からの依頼を受け付ける</span>
							</label>
						)}
						<button
							className="drawer-button logout"
							disabled={busy}
							onClick={async () => {
								if (!(await AppDialog.confirm('ログアウトしますか？', { danger: true, okText: 'ログアウト' }))) return
								setBusy(true)
								try {
									await logout()
								} finally {
									setBusy(false)
								}
							}}
						>
							ログアウト
						</button>
					</div>

					{/* ② 管理者だけが使えるもの（下に、区切り線を入れて分ける） */}
					{me?.isAdmin && (
						<div className="drawer-section drawer-admin">
							<button
								className="drawer-button"
								onClick={() => {
									setOpen(false)
									setListOpen(true)
								}}
							>
								ユーザー一覧
							</button>
							<ViewAsSection closeDrawer={() => setOpen(false)} />
							<button
								className="drawer-button"
								onClick={() => {
									setOpen(false)
									setFeedbackListOpen(true)
								}}
							>
								意見・要望の一覧
							</button>
							<button
								className="drawer-button"
								onClick={() => {
									setOpen(false)
									setNoticeSendOpen(true)
								}}
							>
								お知らせを送る
							</button>
							<button
								className="drawer-button"
								onClick={() => {
									setOpen(false)
									setSentNoticesOpen(true)
								}}
							>
								送信済みのお知らせ
							</button>
							<button className="drawer-button" onClick={runCleanup}>
								自動処理を実行
							</button>
						</div>
					)}
				</div>
			</aside>
			{noticeListOpen && <NoticeListModal onClose={() => setNoticeListOpen(false)} />}
			{noticeSendOpen && <NoticeSendModal onClose={() => setNoticeSendOpen(false)} />}
			{sentNoticesOpen && <SentNoticesModal onClose={() => setSentNoticesOpen(false)} />}
			{feedbackListOpen && <FeedbackListModal onClose={() => setFeedbackListOpen(false)} />}
			{listOpen && <UserListModal onClose={() => setListOpen(false)} onOpenProfile={(id) => setProfile({ userId: id, edit: false })} />}
			{profile && <ProfileModal key={`${profile.userId}-${profile.edit}`} userId={profile.userId} startEdit={profile.edit} onClose={() => setProfile(null)} />}
		</>
	)
}
