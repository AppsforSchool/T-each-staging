import { useState } from 'react'
import { useAuth } from '../auth'
import { Modal } from './Modal'
import { QrLoginModal } from './QrLoginModal'

/**
 * ログインのモーダル。既存のサイトと同じIDとパスワードで、ログインする。
 * 「×」を押す（または背景・Esc）と、onClose が呼ばれる（アプリ側で、「ようこそ」のモーダルに戻す）。
 * ログインに成功すると、アプリ全体が、ログイン済みの表示に切り替わる。
 */
export function LoginModal({ onClose }: { onClose: () => void }) {
	const { login } = useAuth()
	const [id, setId] = useState('')
	const [password, setPassword] = useState('')
	const [error, setError] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)
	const [qrOpen, setQrOpen] = useState(false)

	const submit = async () => {
		if (busy || !id || !password) return
		setBusy(true)
		setError(null)
		try {
			await login(id, password)
		} catch (e) {
			setError('ログインできませんでした（' + ((e as { code?: string }).code ?? '不明なエラー') + '）')
			setBusy(false)
		}
		// 成功したときは、このモーダルごと、画面が切り替わる
	}

	return (
		<Modal title="ログイン" onClose={busy ? undefined : onClose}>
			<div className="modal-body">
				<p className="muted">既存のサイトと同じIDとパスワードでログインします。</p>
				<input
					className="input"
					placeholder="ID"
					value={id}
					onChange={(e) => setId(e.target.value)}
					autoCapitalize="off"
					autoCorrect="off"
					autoFocus
					disabled={busy}
				/>
				<input
					className="input"
					placeholder="パスワード"
					type="password"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && submit()}
					disabled={busy}
				/>
				<button className="qr-link" onClick={() => setQrOpen(true)} disabled={busy}>
					QRコードで入力
				</button>
				<button className="btn" onClick={submit} disabled={busy || !id || !password}>
					{busy ? 'ログイン中…' : 'ログイン'}
				</button>
				{error && <p className="error">{error}</p>}
				<p className="muted qr-trademark">QRコードは株式会社デンソーウェーブの登録商標です。</p>
			</div>
			{qrOpen && (
				<QrLoginModal
					onClose={() => setQrOpen(false)}
					onScanned={(qrId, qrPassword) => {
						// 読み取ったら、入力欄に入れる（ログインは、ボタンを押したとき）
						setId(qrId)
						setPassword(qrPassword)
						setQrOpen(false)
					}}
				/>
			)}
		</Modal>
	)
}
