import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { GuestActiveForTutor, GuestRequestForTutor } from '../../shared/types'
import { ApiError, apiFetch } from '../api'
import { AppDialog } from '../lib/appDialog'
import { useGuestPref } from '../lib/guestPref'
import { SegmentedTabs } from './SegmentedTabs'

type Tab = 'active' | 'pending'

/** ログインしていない人からの依頼（ホームの「依頼」タブの上）。「進行中」（承諾したボード）と「承認待ち」（未対応の依頼）の2つのタブ。どちらも空なら、何も出ない。30秒おきに確認する。 */
export function GuestRequestsSection() {
	const navigate = useNavigate()
	const pref = useGuestPref()
	// 受け付けている人は、新しい依頼を早く知りたいので30秒おき。受け付けていない人は、進行中のボードを確認するだけなので、5分おき（読み取りの回数を抑える）
	const intervalMs = pref === true ? 30_000 : 300_000
	const [items, setItems] = useState<GuestRequestForTutor[]>([])
	const [active, setActive] = useState<GuestActiveForTutor[]>([])
	const [busyId, setBusyId] = useState<string | null>(null)
	const [tab, setTab] = useState<Tab | null>(null) // 自分で選んだタブ（選ぶまでは、状況に応じて自動で決める）

	const load = useCallback(() => {
		apiFetch<{ items: GuestRequestForTutor[]; active: GuestActiveForTutor[] }>('/api/guest-requests', { method: 'POST' })
			.then((r) => {
				setItems(r.items)
				setActive(r.active)
			})
			.catch(() => {}) // 閲覧中・通信できないときは、何も出さない
	}, [])
	useEffect(() => {
		load()
		const t = setInterval(() => document.visibilityState === 'visible' && load(), intervalMs)
		return () => clearInterval(t)
	}, [load, intervalMs])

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
			if (accept) {
				load() // 承諾したら、「進行中」に出す
				setTab('active')
				await AppDialog.alert('承諾しました。「進行中」のタブから、ボードを開けます。')
			}
		} catch (e) {
			await AppDialog.alert(e instanceof ApiError ? e.message : '送信できませんでした')
			load()
		} finally {
			setBusyId(null)
		}
	}

	if (items.length === 0 && active.length === 0) return null
	const fmt = (iso: string) => new Date(iso).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })
	// 開いた直後は、対応が必要な「承認待ち」があれば、そちらを出す（自分で選んだあとは、その選択を優先）
	const shown: Tab = tab ?? (items.length > 0 ? 'pending' : 'active')
	return (
		<section className="card">
			<p>
				<b>ログインしていない人からの依頼</b>
			</p>
			<div style={{ margin: '0.5rem 0' }}>
				<SegmentedTabs
					items={[
						{ id: 'active', label: `進行中（${active.length}）` },
						{ id: 'pending', label: `承認待ち（${items.length}）`, badge: items.length > 0 }, // 対応が必要なので、赤い丸
					]}
					active={shown}
					onChange={setTab}
				/>
			</div>

			{shown === 'active' && (
				<>
					{active.length === 0 && <p className="muted">進行中のボードは、ありません。</p>}
					{active.map((a) => (
						<div key={a.id} className="user-row clickable" role="button" tabIndex={0} onClick={() => navigate(`/g/${a.id}`)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && navigate(`/g/${a.id}`)}>
							<div className="user-row-text" style={{ flex: 1 }}>
								<p>
									<b>{a.guestName}</b>
								</p>
								<p className="muted">{fmt(a.boardExpiresAt)} まで使えます</p>
							</div>
							<span className="muted">開く ›</span>
						</div>
					))}
				</>
			)}

			{shown === 'pending' && (
				<>
					{items.length === 0 && <p className="muted">承認待ちの依頼は、ありません。</p>}
					{items.map((it) => (
						<div key={it.id} className="feedback-row">
							<div className="feedback-head">
								<b>{it.guestName}</b>
								<span className="muted feedback-time">{fmt(it.createdAt)}</span>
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
				</>
			)}
		</section>
	)
}
