import { useState } from 'react'
import { ApiError } from '../api'
import { saveGuestPref, useGuestPref } from '../lib/guestPref'
import { Modal } from './Modal'

/** 初回の質問。まだ選んでいない人にだけ、出る。選ぶまで、閉じられない（選ぶまでは「受け付けない」）。 */
export function GuestPrefModal() {
	const pref = useGuestPref()
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)
	if (pref !== null) return null // 読み込み前（undefined）や、選び済みなら、出さない

	const choose = async (accept: boolean) => {
		setBusy(true)
		setError(null)
		try {
			await saveGuestPref(accept)
		} catch (e) {
			setError(e instanceof ApiError ? e.message : '保存できませんでした。もう一度、お試しください')
			setBusy(false)
		}
	}

	return (
		<Modal title="未ログインの人からの依頼について">
			<div className="modal-body">
				<p>ログインしていない人が、教え合いを体験するために、あなたへ依頼を送れるようにしますか？</p>
				<ul className="muted" style={{ margin: '0.6rem 0', paddingLeft: '1.2rem' }}>
					<li>「受け付ける」にすると、あなたの名前が、依頼の相手の一覧に表示されます（名前だけです）。</li>
					<li>届いた依頼は、承諾するか、断るかを、あなたが選べます。</li>
					<li>選ぶまでは、「受け付けない」になります。</li>
					<li>あとから、ドロワーで、いつでも変えられます。</li>
				</ul>
				{error && <p className="error">{error}</p>}
				<div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
					<button className="btn" onClick={() => choose(true)} disabled={busy}>
						受け付ける
					</button>
					<button className="btn" onClick={() => choose(false)} disabled={busy}>
						受け付けない
					</button>
				</div>
			</div>
		</Modal>
	)
}
