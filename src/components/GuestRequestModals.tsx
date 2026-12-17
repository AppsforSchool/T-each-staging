import { useCallback, useEffect, useState } from 'react'
import { LIMITS } from '../../shared/limits'
import type { GuestRequestView, GuestTutor } from '../../shared/types'
import { ApiError } from '../api'
import { guestFetch, loadSavedGuestRequests, removeSavedGuestRequest, saveGuestRequest, type SavedGuestRequest } from '../lib/guestApi'
import { prepareImage } from '../lib/image'
import { Modal } from './Modal'

const json = (body: unknown): RequestInit => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const msg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)
const fmt = (iso: string) => new Date(iso).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })

const MAX_SAVED_SHOWN = 10

type Picked = { file: File; preview: string }

/** ログインしていない人が、依頼を送る。相手は、「受け付ける」と答えた人の名前の一覧から選ぶ。 */
export function GuestRequestModal({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
	const [tutors, setTutors] = useState<GuestTutor[] | null>(null)
	const [requestsLeft, setRequestsLeft] = useState<number | null>(null)
	const [loadError, setLoadError] = useState<string | null>(null)
	const [tutorId, setTutorId] = useState('')
	const [name, setName] = useState('')
	const [text, setText] = useState('')
	const [comment, setComment] = useState('')
	const [picked, setPicked] = useState<Picked[]>([])
	const [busy, setBusy] = useState(false)
	const [status, setStatus] = useState('')
	const [error, setError] = useState<string | null>(null)

	useEffect(() => {
		guestFetch<{ tutors: GuestTutor[]; requestsLeft: number }>('/api/guest/tutors')
			.then((r) => {
				setTutors(r.tutors)
				setRequestsLeft(r.requestsLeft)
			})
			.catch((e) => setLoadError(msg(e, '読み込めませんでした')))
	}, [])
	useEffect(() => () => picked.forEach((p) => URL.revokeObjectURL(p.preview)), [picked])

	const addFiles = (files: FileList | null) => {
		if (!files) return
		const room = LIMITS.maxImagesPerRequest - picked.length
		const next = Array.from(files)
			.filter((f) => f.type.startsWith('image/'))
			.slice(0, Math.max(0, room))
			.map((file) => ({ file, preview: URL.createObjectURL(file) }))
		setPicked([...picked, ...next])
	}
	const removeAt = (i: number) => {
		URL.revokeObjectURL(picked[i].preview)
		setPicked(picked.filter((_, j) => j !== i))
	}

	const submit = async () => {
		setBusy(true)
		setError(null)
		try {
			const uploadIds: string[] = []
			for (let i = 0; i < picked.length; i++) {
				setStatus(`画像をアップロード中…（${i + 1}/${picked.length}）`)
				const fd = new FormData()
				fd.append('file', await prepareImage(picked[i].file))
				uploadIds.push((await guestFetch<{ uploadId: string }>('/api/guest/images', { body: fd })).uploadId)
			}
			setStatus('依頼を送信中…')
			const r = await guestFetch<{ id: string; key: string }>('/api/guest/requests', json({ tutorId, name, text, comment, uploadIds }))
			saveGuestRequest({ id: r.id, key: r.key })
			onSent()
		} catch (e) {
			setError(msg(e, '送信できませんでした'))
			setBusy(false)
			setStatus('')
		}
	}

	const closed = requestsLeft === 0
	const canSubmit = !busy && !closed && tutorId !== '' && (text.trim() !== '' || picked.length > 0)

	return (
		<Modal title="ログインせずに、依頼を送る" onClose={busy ? undefined : onClose}>
			<div className="modal-body form">
				{loadError && <p className="error">{loadError}</p>}
				{!loadError && tutors === null && <p className="muted">読み込み中…</p>}
				{tutors && tutors.length === 0 && <p className="muted">いま、依頼を受け付けている人がいません。しばらくしてから、もう一度お試しください。</p>}
				{closed && <p className="error">本日の受付は、終了しました。明日、あらためてお試しください。</p>}

				{tutors && tutors.length > 0 && !closed && (
					<>
						<p className="muted">教え合いの体験として、依頼を送れます。相手が承諾すると、あなたの依頼の状況に、結果が出ます。</p>
						<label>
							<span className="label">呼び名（省略できます）</span>
							<input className="input" value={name} maxLength={LIMITS.guestNameMaxChars} onChange={(e) => setName(e.target.value)} disabled={busy} placeholder="例：たろう" />
						</label>
						<label>
							<span className="label">依頼する相手</span>
							<select className="input" value={tutorId} onChange={(e) => setTutorId(e.target.value)} disabled={busy}>
								<option value="">選んでください</option>
								{tutors.map((t) => (
									<option key={t.id} value={t.id}>
										{t.name}
									</option>
								))}
							</select>
						</label>
						<label>
							<span className="label">問題文（画像だけでも構いません）</span>
							<textarea className="input" rows={5} value={text} maxLength={LIMITS.sourceTextMaxChars} onChange={(e) => setText(e.target.value)} disabled={busy} />
							<span className="muted">
								{text.length} / {LIMITS.sourceTextMaxChars}
							</span>
						</label>
						<div className="dropzone">
							<span className="label">画像（{LIMITS.maxImagesPerRequest}枚まで）</span>
							<div className="thumbs">
								{picked.map((p, i) => (
									<div className="thumb" key={p.preview}>
										<img src={p.preview} alt="" />
										<button className="thumb-remove" onClick={() => removeAt(i)} disabled={busy} aria-label="削除">
											×
										</button>
									</div>
								))}
								{picked.length < LIMITS.maxImagesPerRequest && (
									<label className="thumb thumb-add">
										＋
										<input
											type="file"
											accept="image/*"
											multiple
											hidden
											disabled={busy}
											onChange={(e) => {
												addFiles(e.target.files)
												e.target.value = ''
											}}
										/>
									</label>
								)}
							</div>
						</div>
						<label>
							<span className="label">コメント（任意）</span>
							<textarea className="input" rows={3} value={comment} maxLength={LIMITS.commentMaxChars} onChange={(e) => setComment(e.target.value)} disabled={busy} placeholder="どこが分からないか、など" />
						</label>
						{error && <p className="error">{error}</p>}
						{status && <p className="muted">{status}</p>}
						<button className="btn" onClick={submit} disabled={!canSubmit}>
							{busy ? '送信中…' : '依頼を送る'}
						</button>
					</>
				)}
				{(!tutors || tutors.length === 0 || closed) && (
					<button className="btn ghost" onClick={onClose}>
						戻る
					</button>
				)}
			</div>
		</Modal>
	)
}

type Row = { saved: SavedGuestRequest; view: GuestRequestView | null }

/** 送った依頼の一覧と、それぞれの状況（この端末から送った、最大10件）。10秒おきに、確認する。 */
export function GuestStatusModal({ onClose, onNew, onOpenBoard }: { onClose: () => void; onNew: () => void; onOpenBoard: (id: string) => void }) {
	const [rows, setRows] = useState<Row[] | null>(null)

	const load = useCallback(async () => {
		const list = loadSavedGuestRequests()
		const next = await Promise.all(
			list.map(async (saved): Promise<Row> => {
				try {
					return { saved, view: await guestFetch<GuestRequestView>('/api/guest/requests/status', json(saved)) }
				} catch {
					return { saved, view: null } // 確認できない（期限が過ぎて、削除された場合など）
				}
			})
		)
		setRows(next)
	}, [])

	useEffect(() => {
		void load()
		const t = setInterval(() => document.visibilityState === 'visible' && void load(), 10_000)
		return () => clearInterval(t)
	}, [load])

	const remove = (id: string) => {
		removeSavedGuestRequest(id)
		setRows((cur) => cur?.filter((r) => r.saved.id !== id) ?? null)
	}

	const statusText = (v: GuestRequestView) => {
		switch (v.status) {
			case 'requested':
				return `返事を待っています（${fmt(v.expiresAt)} まで）`
			case 'approved':
				return v.boardOpen ? `承諾されました。ボードを使えます（${v.boardExpiresAt ? fmt(v.boardExpiresAt) : ''} まで）` : '承諾されました（ボードを使える期間は、終わりました）'
			case 'declined':
				return '今回は、受けてもらえませんでした'
			case 'expired':
				return '返事がないまま、期限が切れました'
		}
	}

	return (
		<Modal title="送った依頼の状況" onClose={onClose}>
			<div className="modal-body">
				<p className="muted">この端末から送った依頼です（新しい順・最大{MAX_SAVED_SHOWN}件）。ブラウザのデータを消すと、ここには出なくなります。</p>
				{rows === null && <p className="muted">読み込み中…</p>}
				{rows && rows.length === 0 && <p className="muted">送った依頼は、ありません。</p>}
				{rows?.map(({ saved, view }) => (
					<div key={saved.id} className="feedback-row">
						{view ? (
							<>
								<div className="feedback-head">
									<b>{view.tutorName}さんへ</b>
									<span className="muted feedback-time">{fmt(view.createdAt)}</span>
								</div>
								<p className="muted">{view.summary}</p>
								<p>{statusText(view)}</p>
								<div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
									{view.status === 'approved' && view.boardOpen && (
										<button className="btn small" onClick={() => onOpenBoard(saved.id)}>
											ボードを開く
										</button>
									)}
									{view.status !== 'requested' && (
										<button className="btn ghost small" onClick={() => remove(saved.id)}>
											一覧から消す
										</button>
									)}
								</div>
							</>
						) : (
							<>
								<p className="muted">この依頼の状況を確認できません（期限が過ぎて、削除された可能性があります）。</p>
								<button className="btn ghost small" onClick={() => remove(saved.id)}>
									一覧から消す
								</button>
							</>
						)}
					</div>
				))}
				<button className="btn" onClick={onNew}>
					新しい依頼を送る
				</button>
				<button className="btn ghost" onClick={onClose}>
					閉じる
				</button>
			</div>
		</Modal>
	)
}
