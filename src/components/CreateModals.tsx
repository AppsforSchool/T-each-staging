import { type ClipboardEvent, type DragEvent, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LIMITS } from '../../shared/limits'
import { ApiError, apiFetch } from '../api'
import { useAuth } from '../auth'
import { createWhiteboard } from '../lib/boards'
import { loadAllUsers, type ListedUser } from '../lib/allUsers'
import { prepareImage } from '../lib/image'
import { startGroupRoom } from '../lib/rooms'
import { Modal } from './Modal'
import { ProfileTap } from './ProfileTap'
import { UserPicker } from './UserPicker'

// ★ 「依頼する」「グループをつくる」「公開ホワイトボードをつくる」の、作成画面。どれも、画面を移動せず、モーダルで出す。
//   モーダルの外側は、中身の左寄せ（.modal-body）にして、共通の Modal（components/Modal.tsx）を使う。

const msg = (e: unknown, fallback: string) => (e instanceof ApiError || e instanceof Error ? e.message : fallback)

// ------------------------------------------------------------------------------------------
// 依頼する：① 相手を選ぶ → ② 問題文・画像・コメントを入れて、送る
// ------------------------------------------------------------------------------------------
type Picked = { file: File; preview: string }

export function CreateRequestModal({ onClose }: { onClose: () => void }) {
	const { userId } = useAuth()
	const [tutor, setTutor] = useState<ListedUser | null>(null)
	const [text, setText] = useState('')
	const [comment, setComment] = useState('')
	const [picked, setPicked] = useState<Picked[]>([])
	const [busy, setBusy] = useState(false)
	const [status, setStatus] = useState('')
	const [dragging, setDragging] = useState(false)
	const [error, setError] = useState<string | null>(null)

	// 選んだ画像の、プレビュー用URLを片付ける
	useEffect(() => () => picked.forEach((p) => URL.revokeObjectURL(p.preview)), [picked])

	const addFiles = (files: FileList | File[] | null) => {
		if (!files) return
		const room = LIMITS.maxImagesPerRequest - picked.length
		const next = Array.from(files)
			.filter((f) => (LIMITS.imageMimeTypes as readonly string[]).includes(f.type) || f.type.startsWith('image/'))
			.slice(0, Math.max(0, room))
			.map((file) => ({ file, preview: URL.createObjectURL(file) }))
		setPicked([...picked, ...next])
	}
	// ドラッグ＆ドロップ（ファイルだけを受ける）
	const onDragOver = (e: DragEvent<HTMLElement>) => {
		if (busy || !Array.from(e.dataTransfer.types).includes('Files')) return
		e.preventDefault() // これをしないと、ブラウザが、画像を開いてしまう
		setDragging(true)
	}
	const onDrop = (e: DragEvent<HTMLElement>) => {
		if (!Array.from(e.dataTransfer.types).includes('Files')) return
		e.preventDefault()
		setDragging(false)
		if (!busy) addFiles(e.dataTransfer.files)
	}
	// 貼り付け（コピーした画像・スクリーンショットを、Ctrl+V / ⌘+V）
	const onPaste = (e: ClipboardEvent<HTMLElement>) => {
		if (busy) return
		const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'))
		if (files.length === 0) return // 文字の貼り付けは、そのまま
		e.preventDefault()
		addFiles(files)
	}

	const removeAt = (i: number) => {
		URL.revokeObjectURL(picked[i].preview)
		setPicked(picked.filter((_, j) => j !== i))
	}

	const submit = async () => {
		if (!tutor) return
		setBusy(true)
		setError(null)
		try {
			const uploadIds: string[] = []
			for (let i = 0; i < picked.length; i++) {
				setStatus(`画像をアップロード中…（${i + 1}/${picked.length}）`)
				const prepared = await prepareImage(picked[i].file)
				const fd = new FormData()
				fd.append('file', prepared)
				const r = await apiFetch<{ uploadId: string }>('/api/images', { method: 'POST', body: fd })
				uploadIds.push(r.uploadId)
			}
			setStatus('依頼を送信中…')
			await apiFetch<{ sessionId: string }>('/api/sessions', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ tutorId: tutor.id, text, comment, uploadIds }),
			})
			onClose() // 送った依頼は、ホームの「返答待ち」に出る
		} catch (e) {
			setError(msg(e, '送信できませんでした'))
			setBusy(false)
			setStatus('')
		}
	}

	// ---- ① 相手を選ぶ ----
	if (!tutor)
		return (
			<Modal title="依頼する相手を選ぶ" onClose={onClose}>
				<div className="modal-body">
					<UserPicker
						exceptId={userId}
						action={(id) => (
							<button
								className="btn small"
								onClick={() =>
									void loadAllUsers().then((all) => {
										const u = all.find((x) => x.id === id)
										if (u) setTutor(u)
									})
								}
							>
								選ぶ
							</button>
						)}
					/>
				</div>
			</Modal>
		)

	// ---- ② 依頼の内容 ----
	const canSubmit = !busy && (text.trim() !== '' || picked.length > 0)
	return (
		<Modal title="依頼する" onClose={busy ? () => {} : onClose}>
			<div className="modal-body form" onPaste={onPaste} onDragOver={onDragOver} onDrop={onDrop}>
				<div className="profile-row">
					<ProfileTap userId={tutor.id}>{tutor.imageUrl ? <img className="avatar" src={tutor.imageUrl} alt="" /> : <div className="avatar" />}</ProfileTap>
					<div style={{ flex: 1 }}>
						<p className="muted">依頼する相手</p>
						<ProfileTap userId={tutor.id}>
							<b>{tutor.name}</b>
						</ProfileTap>
					</div>
					<button className="btn ghost small" onClick={() => setTutor(null)} disabled={busy}>
						選び直す
					</button>
				</div>

				<label>
					<span className="label">問題文（画像だけでも構いません）</span>
					<textarea className="input" rows={5} value={text} maxLength={LIMITS.sourceTextMaxChars} onChange={(e) => setText(e.target.value)} disabled={busy} />
					<span className="muted">
						{text.length} / {LIMITS.sourceTextMaxChars}
					</span>
				</label>

				<div className={`dropzone ${dragging ? 'dragging' : ''}`} onDragLeave={() => setDragging(false)}>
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
					<p className="dropzone-hint">ここに画像をドラッグ＆ドロップするか、「＋」で選びます。コピーした画像は、貼り付け（Ctrl+V）もできます。</p>
				</div>

				<label>
					<span className="label">コメント（任意）</span>
					<textarea
						className="input"
						rows={3}
						value={comment}
						maxLength={LIMITS.commentMaxChars}
						onChange={(e) => setComment(e.target.value)}
						disabled={busy}
						placeholder="どこが分からないか、など"
					/>
					<span className="muted">
						{comment.length} / {LIMITS.commentMaxChars}
					</span>
				</label>

				{error && <p className="error">{error}</p>}
				{status && <p className="muted">{status}</p>}
				<button className="btn" onClick={submit} disabled={!canSubmit}>
					{busy ? '送信中…' : '依頼する'}
				</button>
			</div>
		</Modal>
	)
}

// ------------------------------------------------------------------------------------------
// グループをつくる：名前をつけ、自分以外の2人以上を選ぶ
// ------------------------------------------------------------------------------------------
export function CreateGroupModal({ onClose }: { onClose: () => void }) {
	const { userId } = useAuth()
	const navigate = useNavigate()
	const [name, setName] = useState('')
	const [selected, setSelected] = useState<string[]>([])
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const maxPick = LIMITS.groupMaxMembers - 1
	const canCreate = !busy && !!name.trim() && selected.length >= LIMITS.groupMinInvitees && selected.length <= maxPick
	const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

	const create = async () => {
		setBusy(true)
		setError(null)
		try {
			const { roomId } = await startGroupRoom(name, selected)
			onClose()
			navigate(`/r/${roomId}`)
		} catch (e) {
			setError(msg(e, 'グループをつくれませんでした'))
			setBusy(false)
		}
	}

	return (
		<Modal title="グループをつくる" onClose={busy ? () => {} : onClose}>
			<div className="modal-body form">
				<p className="muted">
					名前をつけて、自分以外の{LIMITS.groupMinInvitees}人以上（最大{maxPick}人）を選びます。招待された人が承認すると、参加できます。
				</p>
				<label>
					<span className="label">グループの名前（{LIMITS.groupNameMaxChars}文字まで）</span>
					<input className="input" value={name} maxLength={LIMITS.groupNameMaxChars} onChange={(e) => setName(e.target.value)} placeholder="例：数学の勉強会" disabled={busy} />
				</label>

				<UserPicker
					exceptId={userId}
					action={(id) => (
						<label className="check">
							<input type="checkbox" checked={selected.includes(id)} onChange={() => toggle(id)} disabled={busy} />
							<span>選ぶ</span>
						</label>
					)}
				/>

				<p>
					選んだ人：<b>{selected.length}人</b>
					<span className="muted">（{LIMITS.groupMinInvitees}人以上）</span>
				</p>
				{error && <p className="error">{error}</p>}
				<button className="btn" onClick={create} disabled={!canCreate}>
					{busy ? 'つくっています…' : 'グループをつくる'}
				</button>
			</div>
		</Modal>
	)
}

// ------------------------------------------------------------------------------------------
// 公開ホワイトボードをつくる：名前をつける
// ------------------------------------------------------------------------------------------
export function CreateBoardModal({ onClose }: { onClose: () => void }) {
	const navigate = useNavigate()
	const [title, setTitle] = useState('')
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const create = async () => {
		setBusy(true)
		setError(null)
		try {
			const { boardId } = await createWhiteboard(title)
			onClose()
			navigate(`/b/${boardId}`)
		} catch (e) {
			setError(msg(e, 'ボードをつくれませんでした'))
			setBusy(false)
		}
	}

	return (
		<Modal title="公開ホワイトボードをつくる" onClose={busy ? () => {} : onClose}>
			<div className="modal-body form">
				<p className="muted">自分だけが書けて、ログインしている人なら、誰でも見られるボードです。見る人は、コメントできます。</p>
				<label>
					<span className="label">名前（{LIMITS.boardTitleMaxChars}文字まで）</span>
					<input
						className="input"
						value={title}
						maxLength={LIMITS.boardTitleMaxChars}
						onChange={(e) => setTitle(e.target.value)}
						placeholder="例：二次関数のまとめ"
						disabled={busy}
						autoFocus
					/>
				</label>
				{error && <p className="error">{error}</p>}
				<button className="btn" disabled={busy || !title.trim()} onClick={create}>
					{busy ? 'つくっています…' : 'つくる'}
				</button>
			</div>
		</Modal>
	)
}
