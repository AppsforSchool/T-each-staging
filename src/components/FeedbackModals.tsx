import { useEffect, useState } from 'react'
import { LIMITS } from '../../shared/limits'
import type { FeedbackItem } from '../../shared/types'
import { ApiError, apiFetch } from '../api'
import { AppDialog } from '../lib/appDialog'
import { useUser } from '../lib/users'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import { ProfileTap } from './ProfileTap'

/** 意見・要望を送るモーダル。自由記述で、500文字まで。 */
export function FeedbackModal({ onClose }: { onClose: () => void }) {
	const [text, setText] = useState('')
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const send = async () => {
		setBusy(true)
		setError(null)
		try {
			await apiFetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })
			onClose()
			await AppDialog.alert('送信しました。ご意見・ご要望を、ありがとうございます。')
		} catch (e) {
			setError(e instanceof ApiError ? e.message : '送信できませんでした')
			setBusy(false)
		}
	}

	return (
		<Modal title="意見・要望" onClose={busy ? undefined : onClose}>
			<div className="modal-body form">
				<p className="muted">T-eachについての、ご意見・ご要望を、自由に書いてください。送った内容は、管理者が見ます。</p>
				<label>
					<textarea
						className="input"
						rows={7}
						value={text}
						maxLength={LIMITS.feedbackMaxChars}
						onChange={(e) => setText(e.target.value)}
						disabled={busy}
						placeholder="例：こんな機能がほしい、ここが使いにくい、など"
						autoFocus
					/>
					<span className="muted">
						{text.length} / {LIMITS.feedbackMaxChars}
					</span>
				</label>
				{error && <p className="error">{error}</p>}
				<button className="btn" onClick={send} disabled={busy || !text.trim()}>
					{busy ? '送信中…' : '送信する'}
				</button>
			</div>
		</Modal>
	)
}

const fmt = (iso: string) => {
	const d = new Date(iso)
	if (Number.isNaN(d.getTime())) return ''
	return d.toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })
}

function FeedbackRow({ item }: { item: FeedbackItem }) {
	const u = useUser(item.userId)
	return (
		<div className="feedback-row">
			<div className="feedback-head">
				<ProfileTap userId={item.userId}>
					<Avatar name={u?.name ?? item.userId} imageUrl={u?.imageUrl} size="small" />
				</ProfileTap>
				<ProfileTap userId={item.userId}>
					<b>{u?.name ?? item.userId}</b>
				</ProfileTap>
				<span className="muted feedback-time">{fmt(item.createdAt)}</span>
			</div>
			<p className="pre feedback-text">{item.text}</p>
		</div>
	)
}

/** 意見・要望の一覧（管理者だけ）。新しい順。 */
export function FeedbackListModal({ onClose }: { onClose: () => void }) {
	const [items, setItems] = useState<FeedbackItem[] | null>(null)
	const [error, setError] = useState<string | null>(null)

	useEffect(() => {
		apiFetch<{ items: FeedbackItem[] }>('/api/admin/feedback', { method: 'POST' })
			.then((r) => setItems(r.items))
			.catch((e) => setError(e instanceof ApiError ? e.message : '読み込めませんでした'))
	}, [])

	return (
		<Modal title="意見・要望の一覧" onClose={onClose}>
			<div className="modal-body">
				{error && <p className="error">{error}</p>}
				{!error && items === null && <p className="muted">読み込み中…</p>}
				{items && items.length === 0 && <p className="muted">まだ、届いていません。</p>}
				{items && items.length > 0 && <p className="muted">{items.length}件（新しい順）</p>}
				{items?.map((i) => <FeedbackRow key={i.id} item={i} />)}
			</div>
		</Modal>
	)
}
