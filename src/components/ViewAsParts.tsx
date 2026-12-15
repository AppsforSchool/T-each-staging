import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { useViewAs } from '../lib/viewAs'
import { Modal } from './Modal'
import { UserPicker } from './UserPicker'

/** 閲覧中であることを示す帯（ヘッダーの下。閲覧していないときは、何も出さない）。 */
export function ViewAsBanner() {
	const { viewAsUserId, viewAsName, stopViewAs } = useViewAs()
	const navigate = useNavigate()
	if (!viewAsUserId) return null
	return (
		<div className="view-as-banner">
			<span className="view-as-banner-text">「{viewAsName || viewAsUserId}」として閲覧中（閲覧のみ・操作はできません）</span>
			<button
				onClick={() => {
					stopViewAs()
					navigate('/')
				}}
			>
				戻る
			</button>
		</div>
	)
}

/** アカウント情報のパネルの「アカウントの切り替え」欄と、アカウントの選択モーダル。 */
export function ViewAsSection({ closeDrawer }: { closeDrawer: () => void }) {
	const { userId } = useAuth()
	const { viewAsUserId, viewAsName, startViewAs, stopViewAs } = useViewAs()
	const navigate = useNavigate()
	const [pickOpen, setPickOpen] = useState(false)

	return (
		<>
			<div className="drawer-section view-as-section">
				<p className="title">アカウントの切り替え</p>
				{viewAsUserId && (
					<>
						<p>
							閲覧中: <strong>{viewAsName || viewAsUserId}</strong>
						</p>
						<button
							className="drawer-button"
							onClick={() => {
								stopViewAs()
								closeDrawer()
								navigate('/')
							}}
						>
							自分のアカウントに戻る
						</button>
					</>
				)}
				<button className="drawer-button" onClick={() => setPickOpen(true)}>
					{viewAsUserId ? '別のアカウントを選ぶ' : '他のアカウントとして閲覧'}
				</button>
				<p className="view-as-note">選んだアカウントの画面を、閲覧のみで見ます。承認や送信などの操作は、できません。</p>
			</div>

			{pickOpen && (
				<Modal title="閲覧するアカウントを選ぶ" onClose={() => setPickOpen(false)}>
					<div className="modal-body">
						<p className="muted">選んだアカウントの、依頼・グループ・公開ホワイトボードを、閲覧のみで見ます。</p>
						<UserPicker
							exceptId={userId}
							action={(id, name) => (
								<button
									className="btn small"
									onClick={() => {
										startViewAs(id, name)
										setPickOpen(false)
										closeDrawer()
										navigate('/')
									}}
								>
									閲覧する
								</button>
							)}
						/>
					</div>
				</Modal>
			)}
		</>
	)
}
