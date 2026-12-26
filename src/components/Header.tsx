import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AccountMenu } from './AccountDrawer'
import { FeedbackModal } from './FeedbackModals'
import { ViewAsBanner } from './ViewAsParts'
import { useViewOnly } from '../lib/viewAs'
import { CallBar } from './CallOverlay'
import { GroupCallBar } from './GroupCallUi'

export function Logo() {
	return (
		<span className="logo">
			T-<span className="logo-each">each</span>
		</span>
	)
}

/** guest：アカウントなし（試し利用）のとき。アカウント情報の代わりに「ログイン」を出し、通話の帯は出さない。 */
export function Header({ guest = false, onLogin }: { guest?: boolean; onLogin?: () => void }) {
	const [feedbackOpen, setFeedbackOpen] = useState(false)
	const viewOnly = useViewOnly()
	return (
		<div className="app-top">
		<header className="app-header">
			<div className="title-area">
				{/* ロゴを押すと、ホームに戻る */}
				<Link to="/" className="logo-link" aria-label="ホームに戻る" data-tour="logo">
					<Logo />
				</Link>
			</div>
			<div className="user-data">
				{guest ? (
					<button className="btn small" onClick={onLogin}>
						ログイン
					</button>
				) : (
					<>
						{!viewOnly && (
							<button className="account-button feedback-button" onClick={() => setFeedbackOpen(true)}>
								意見・要望
							</button>
						)}
						<AccountMenu />
					</>
				)}
			</div>
		</header>
		{!guest && <ViewAsBanner />}
		{!guest && <CallBar />}
		{!guest && <GroupCallBar />}
		{feedbackOpen && <FeedbackModal onClose={() => setFeedbackOpen(false)} />}
		</div>
	)
}
