import { useState } from 'react'
import { useAuth } from '../auth'
import { markContinued } from '../lib/entry'
import { useUser } from '../lib/users'
import { Avatar } from './Avatar'
import { Modal } from './Modal'

// ★ T-eachを開いたときの、入口のモーダル。どれも、必ず選んでもらうので、閉じる手段（×・背景・Esc）は、つけない。

/** 他のサイトでログイン済みの人が、この端末で、T-eachを初めて開いたとき。共用の端末で、別の人のアカウントのまま入らないための確認。 */
export function ContinueAccountModal({ userId, onContinue }: { userId: string; onContinue: () => void }) {
	const { logout } = useAuth()
	const me = useUser(userId)
	const [busy, setBusy] = useState(false)
	return (
		<Modal title="T-eachへようこそ">
			<div className="modal-body">
				<div className="entry-account">
					<Avatar name={me?.name ?? userId} imageUrl={me?.imageUrl} size="large" />
					<p>
						<b>{me?.name ?? userId}</b>
						<span className="muted"> （ID: {userId}）</span>
					</p>
				</div>
				<p className="muted">他のサイトでログインしているアカウントです。このアカウントで、T-eachを使いますか？</p>
				<button
					className="btn"
					onClick={() => {
						markContinued(userId)
						onContinue()
					}}
				>
					このアカウントで続ける
				</button>
				<button
					className="btn ghost"
					disabled={busy}
					onClick={async () => {
						setBusy(true)
						try {
							await logout() // ログアウトすると、次の画面（アカウントなし／ログイン）に切り替わる
						} finally {
							setBusy(false)
						}
					}}
				>
					別のアカウントで入る
				</button>
			</div>
		</Modal>
	)
}

/** 未ログインのとき。アカウントなしで、ボードを試すか、ログインするか。 */
export function GuestEntryModal({ onGuest, onLogin, onRequest, onStatus }: { onGuest: () => void; onLogin: () => void; onRequest: () => void; onStatus?: (() => void) | undefined }) {
	return (
		<Modal title="T-eachへようこそ">
			<div className="modal-body">
				<p className="muted">ログインしていません。アカウントがなくても、ホワイトボードを試すことができます。</p>
				<button className="btn" onClick={onGuest}>
					アカウントなしで利用する
				</button>
				<button className="btn" onClick={onRequest}>
					ログインせずに、依頼を送る
				</button>
				{onStatus && (
					<button className="btn ghost" onClick={onStatus}>
						送った依頼の状況を見る
					</button>
				)}
				<button className="btn ghost" onClick={onLogin}>
					ログイン
				</button>
			</div>
		</Modal>
	)
}

/** 「アカウントなしで利用する」を選んだあとに、できることと、保存されないことを、伝える。 */
export function GuestNoticeModal({ onStart }: { onStart: () => void }) {
	return (
		<Modal title="おためし利用について">
			<div className="modal-body">
				<ul className="entry-list">
					<li>
						ホワイトボードに、自由に<b>試し書き</b>できます。画像の貼り付けと、画像としての書き出し（ダウンロード）も使えます。
					</li>
					<li>
						描いたものは、<b>保存されません</b>。ページを閉じたり、再読み込みしたりすると、消えます。
					</li>
					<li>依頼、グループ、公開ホワイトボードなどは、ログインすると使えます。</li>
				</ul>
				<button className="btn" onClick={onStart}>
					はじめる
				</button>
			</div>
		</Modal>
	)
}
