import { useCallback, useEffect, useState } from 'react'
import type { GuestRequestForTutor } from '../../shared/types'
import { ApiError, apiFetch } from '../api'
import { AppDialog } from '../lib/appDialog'

/** 外部（ログインしていない人）からの依頼。ホームの「依頼」タブの上に出す。未対応のものがなければ、何も出ない。30秒おきに確認する。 */
export function GuestRequestsSection() {
	const [items, setItems] = useState<GuestRequestForTutor[]>([])
	const [busyId, setBusyId] = useState<string | null>(null)

	const load = useCallback(() => {
		apiFetch<{ items: GuestRequestForTutor[] }>('/api/guest-requests', { method: 'POST' })
			.then((r) => setItems(r.items))
			.catch(() => {}) // 閲覧中・通信できないときは、何も出さない
	}, [])
	useEffect(() => {
		load()
		const t = setInterval(() => document.visibilityState === 'visible' && load(), 30_000)
		return () => clearInterval(t)
	}, [load])

	const respond = async (it: GuestRequestForTutor, accept: boolean) => {
		const ok = await AppDialog.confirm(accept ? `「${it.guestName}」さんの依頼を、承諾しますか？` : `「${it.guestName}」さんの依頼を、断りますか？`, {
			okText: accept ? '承諾する' : '断る',
			danger: !accept,
		})
		if (!ok) return
		setBusyId(it.id)
		try {
			await apiFetch(`/api/guest-requests/${it.id}/respond`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ accept }),
			})
			setItems((cur) => cur.filter((x) => x.id !== it.id))
		} catch (e) {
			await AppDialog.alert(e instanceof ApiError ? e.message : '送信できませんでした')
			load()
		} finally {
			setBusyId(null)
		}
	}

	if (items.length === 0) return null
	return (
		<section className="card">
			<p>
				<b>外部からの依頼</b> <span className="muted">（ログインしていない人から・{items.length}件）</span>
			</p>
			{items.map((it) => (
				<div key={it.id} className="feedback-row">
					<div className="feedback-head">
						<b>{it.guestName}</b>
						<span className="muted feedback-time">{new Date(it.createdAt).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })}</span>
					</div>
					{it.text && <p className="pre feedback-text">{it.text}</p>}
					{it.imageUrls.length > 0 && (
						<div className="thumbs">
							{it.imageUrls.map((u) => (
								<a key={u} className="thumb" href={u} target="_blank" rel="noreferrer">
									<img src={u} alt="" />
								</a>
							))}
						</div>
					)}
					{it.comment && <p className="muted pre">コメント：{it.comment}</p>}
					<div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.4rem' }}>
						<button className="btn small" onClick={() => respond(it, true)} disabled={busyId === it.id}>
							承諾する
						</button>
						<button className="btn ghost small" onClick={() => respond(it, false)} disabled={busyId === it.id}>
							断る
						</button>
					</div>
				</div>
			))}
		</section>
	)
}
