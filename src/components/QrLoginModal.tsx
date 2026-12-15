import { useCallback, useEffect, useRef, useState } from 'react'
import { startQrScan, type QrScan } from '../lib/qrScanner'
import { Modal } from './Modal'

const READER_ID = 'login-qr-reader'

/**
 * 「QRコードで入力」のモーダル。他のサイトと同じ、「ID パスワード」（半角スペース区切り）のQRコードを読み取って、
 * onScanned(ID, パスワード) を呼ぶ。読み取っただけでは、ログインしない（入力欄に入れるだけ）。
 */
export function QrLoginModal({ onClose, onScanned }: { onClose: () => void; onScanned: (id: string, password: string) => void }) {
	const [failed, setFailed] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const scan = useRef<QrScan | null>(null)
	const alive = useRef(true)

	const begin = useCallback(async () => {
		setFailed(false)
		setError(null)
		try {
			const s = await startQrScan(READER_ID, (text) => {
				const parts = text.split(' ')
				if (parts.length === 2 && parts[0] && parts[1]) onScanned(parts[0], parts[1])
				else if (alive.current) setFailed(true) // 他の用途のQRコード
			})
			if (!alive.current) await s.stop() // 準備している間に、閉じられた
			else scan.current = s
		} catch (e) {
			if (!alive.current) return
			const name = (e as { name?: string })?.name
			setError(
				name === 'NotAllowedError' || (typeof e === 'string' && /permission/i.test(e))
					? 'カメラの使用が許可されていません。ブラウザの設定で許可してから、もう一度お試しください。'
					: e instanceof Error && e.message.startsWith('QR')
						? e.message
						: 'カメラを起動できませんでした。ブラウザの権限を確認してください。'
			)
		}
	}, [onScanned])

	useEffect(() => {
		alive.current = true
		void begin()
		return () => {
			alive.current = false
			void scan.current?.stop() // 閉じたら、カメラを止める
			scan.current = null
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [])

	return (
		<Modal title="QRコードで入力" onClose={onClose}>
			<div className="modal-body">
				<div id={READER_ID} className="qr-reader" />
				{!failed && !error && <p className="muted">QRコードを、枠の中に映してください。</p>}
				{error && <p className="error">{error}</p>}
				{failed && (
					<>
						<p className="qr-failed">非対応のQRコードです｡</p>
						<button className="btn small" onClick={() => void begin()}>
							もう一度
						</button>
					</>
				)}
			</div>
		</Modal>
	)
}
