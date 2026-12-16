import { useEffect, useMemo, useState } from 'react'
import { LIMITS } from '../../shared/limits'
import type { NoticeItem, NoticeListResult, NoticeSeenMap, SentNoticeItem } from '../../shared/types'
import { ApiError, apiFetch } from '../api'
import { useAllUsers } from '../lib/allUsers'
import { AppDialog } from '../lib/appDialog'
import { showNotice } from '../lib/notices'
import { reloadLatest } from '../lib/reload'
import { Modal } from './Modal'
import { UserPicker } from './UserPicker'

const fmt = (iso: string) => {
	const d = new Date(iso)
	if (Number.isNaN(d.getTime())) return ''
	return d.toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })
}

const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

function NoticeRow({ item, extra }: { item: NoticeItem; extra?: React.ReactNode }) {
	return (
		<div className="feedback-row">
			<div className="feedback-head">
				<b className="notice-title">{item.title || 'お知らせ'}</b>
				<span className="muted feedback-time">{fmt(item.createdAt)}</span>
			</div>
			<p className="pre feedback-text">{item.text}</p>
			{extra}
		</div>
	)
}

/** 一覧の1行。件名と日時だけを出す。押すと、お知らせのアラートを、もう一度出す。 */
function NoticeListRow({ item }: { item: NoticeItem }) {
	const open = async () => {
		if (await showNotice(item)) await reloadLatest()
	}
	return (
		<div className="user-row clickable" role="button" tabIndex={0} onClick={open} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && open()}>
			<div className="user-row-text" style={{ flex: 1 }}>
				<p>
					<b className="notice-title">{item.title || 'お知らせ'}</b>
				</p>
				<p className="muted">{fmt(item.createdAt)}</p>
			</div>
		</div>
	)
}

/** 過去のお知らせ（自分が受け取ったもの）。新しい順。 */
export function NoticeListModal({ onClose }: { onClose: () => void }) {
	const [items, setItems] = useState<NoticeItem[] | null>(null)
	const [error, setError] = useState<string | null>(null)

	useEffect(() => {
		apiFetch<NoticeListResult>('/api/notices', { method: 'POST' })
			.then((r) => setItems(r.items))
			.catch((e) => setError(e instanceof ApiError ? e.message : '読み込めませんでした'))
	}, [])

	return (
		<Modal title="お知らせ" onClose={onClose}>
			<div className="modal-body">
				{error && <p className="error">{error}</p>}
				{!error && items === null && <p className="muted">読み込み中…</p>}
				{items && items.length === 0 && <p className="muted">お知らせは、まだありません。</p>}
				{items?.map((n) => <NoticeListRow key={n.id} item={n} />)}
			</div>
		</Modal>
	)
}

/** お知らせを送る（管理者だけ）。全員／選んだ人（1人でも、何人でも）。 */
export function NoticeSendModal({ onClose }: { onClose: () => void }) {
	const [title, setTitle] = useState('')
	const [text, setText] = useState('')
	const [audience, setAudience] = useState<'all' | 'some'>('all')
	const [selected, setSelected] = useState<string[]>([])
	const [updateButton, setUpdateButton] = useState(false)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const toggle = (id: string) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
	const canSend = !busy && text.trim() !== '' && (audience === 'all' || selected.length > 0)

	const send = async () => {
		const who = audience === 'all' ? '全員' : `選んだ${selected.length}人`
		if (!(await AppDialog.confirm(`${who}に、お知らせを送りますか？\n\n送ったあとは、取り消せません（送信済みの一覧から、削除はできます）。`, { okText: '送る' }))) return
		setBusy(true)
		setError(null)
		try {
			await apiFetch('/api/admin/notices/send', json({ title, text, audience, targetIds: audience === 'some' ? selected : [], updateButton }))
			onClose()
			await AppDialog.alert(`${who}に、送信しました。`)
		} catch (e) {
			setError(e instanceof ApiError ? e.message : '送信できませんでした')
			setBusy(false)
		}
	}

	return (
		<Modal title="お知らせを送る" onClose={busy ? undefined : onClose}>
			<div className="modal-body form">
				<label>
					<span className="label">件名（省略できます。{LIMITS.noticeTitleMaxChars}文字まで）</span>
					<input className="input" value={title} maxLength={LIMITS.noticeTitleMaxChars} onChange={(e) => setTitle(e.target.value)} disabled={busy} placeholder="例：メンテナンスのお知らせ" />
				</label>
				<label>
					<span className="label">本文</span>
					<textarea className="input" rows={6} value={text} maxLength={LIMITS.noticeMaxChars} onChange={(e) => setText(e.target.value)} disabled={busy} />
					<span className="muted">
						{text.length} / {LIMITS.noticeMaxChars}
					</span>
				</label>

				<label className="check">
					<input type="checkbox" checked={updateButton} onChange={(e) => setUpdateButton(e.target.checked)} disabled={busy} />
					<span>「最新バージョンに更新」ボタンをつける</span>
				</label>

				<div>
					<span className="label">送る相手</span>
					<label className="check">
						<input type="radio" name="notice-audience" checked={audience === 'all'} onChange={() => setAudience('all')} disabled={busy} />
						<span>全員（これから参加する人にも、表示されます）</span>
					</label>
					<label className="check">
						<input type="radio" name="notice-audience" checked={audience === 'some'} onChange={() => setAudience('some')} disabled={busy} />
						<span>選んだ人だけ（1人でも、何人でも）</span>
					</label>
				</div>

				{audience === 'some' && (
					<>
						<UserPicker
							exceptId={null}
							action={(id) => (
								<label className="check">
									<input type="checkbox" checked={selected.includes(id)} onChange={() => toggle(id)} disabled={busy} />
									<span>選ぶ</span>
								</label>
							)}
						/>
						<p>
							選んだ人：<b>{selected.length}人</b>
						</p>
					</>
				)}

				{error && <p className="error">{error}</p>}
				<button className="btn" onClick={send} disabled={!canSend}>
					{busy ? '送信中…' : '送信する'}
				</button>
			</div>
		</Modal>
	)
}

/** 送信済みのお知らせ（管理者だけ）。宛先の確認と、削除。 */
export function SentNoticesModal({ onClose }: { onClose: () => void }) {
	const [items, setItems] = useState<SentNoticeItem[] | null>(null)
	const [seen, setSeen] = useState<NoticeSeenMap | null>(null) // 利用者ごとの「ここまで見た」日時（読み込めなかったら null＝閲覧状況は出さない）
	const [error, setError] = useState<string | null>(null)
	const { users } = useAllUsers()
	const nameOf = useMemo(() => new Map((users ?? []).map((u) => [u.id, u.name])), [users])

	useEffect(() => {
		apiFetch<{ items: SentNoticeItem[] }>('/api/admin/notices', { method: 'POST' })
			.then((r) => setItems(r.items))
			.catch((e) => setError(e instanceof ApiError ? e.message : '読み込めませんでした'))
		apiFetch<{ seen: NoticeSeenMap }>('/api/admin/notices/seen', { method: 'POST' })
			.then((r) => setSeen(r.seen))
			.catch(() => {})
	}, [])

	// お知らせごとの閲覧状況。「見た」＝その人の seenAt が、お知らせの作成日時以降（ここまで見た、の記録が、そのお知らせに届いている）
	const statusOf = (n: SentNoticeItem) => {
		if (!seen) return null
		const targets = n.audience === 'all' ? (users ?? []).map((u) => u.id) : n.targetIds
		const read = targets.filter((id) => !!seen[id] && seen[id] >= n.createdAt)
		const unread = targets.filter((id) => !read.includes(id))
		return { read, unread }
	}
	const names = (ids: string[]) => (ids.length === 0 ? 'なし' : ids.map((id) => nameOf.get(id) ?? id).join('、'))

	const remove = async (n: SentNoticeItem) => {
		if (!(await AppDialog.confirm('このお知らせを削除しますか？\n受け取った人の履歴からも、消えます。', { danger: true, okText: '削除する' }))) return
		try {
			await apiFetch(`/api/admin/notices/${n.id}/delete`, { method: 'POST' })
			setItems((cur) => cur?.filter((x) => x.id !== n.id) ?? null)
		} catch (e) {
			await AppDialog.alert(e instanceof ApiError ? e.message : '削除できませんでした')
		}
	}

	const statusView = (n: SentNoticeItem) => {
		const st = statusOf(n)
		if (!st) return null
		const total = st.read.length + st.unread.length
		return (
			<details style={{ margin: '0.3rem 0' }}>
				<summary>
					閲覧済み {st.read.length} / {total}人
				</summary>
				<p className="muted">閲覧済み：{names(st.read)}</p>
				<p className="muted">未閲覧：{names(st.unread)}</p>
			</details>
		)
	}

	const target = (n: SentNoticeItem) => (n.audience === 'all' ? '全員' : n.targetIds.map((id) => nameOf.get(id) ?? id).join('、'))

	return (
		<Modal title="送信済みのお知らせ" onClose={onClose}>
			<div className="modal-body">
				{error && <p className="error">{error}</p>}
				{!error && items === null && <p className="muted">読み込み中…</p>}
				{items && items.length === 0 && <p className="muted">まだ、送っていません。</p>}
				{items?.map((n) => (
					<NoticeRow
						key={n.id}
						item={n}
						extra={
							<>
								{statusView(n)}
								<p className="muted">{n.updateButton ? '［更新ボタンつき］ ' : ''}宛先：{target(n)}{n.audience === 'some' ? `（${n.targetIds.length}人）` : ''}</p>
								<button className="btn small" onClick={() => remove(n)}>
									削除
								</button>
							</>
						}
					/>
				))}
			</div>
		</Modal>
	)
}
