import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LIMITS } from '../../shared/limits'
import { ApiError } from '../api'
import { useAuth } from '../auth'
import { Header } from '../components/Header'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { type BoardRow, createWhiteboard, usePublicWhiteboards } from '../lib/boards'
import { useUser } from '../lib/users'

function BoardItem({ row, mine }: { row: BoardRow; mine: boolean }) {
	const navigate = useNavigate()
	const owner = useUser(mine ? null : row.data.ownerId)
	return (
		<div className="user-row clickable" onClick={() => navigate(`/b/${row.id}`)}>
			<div className="user-row-text" style={{ flex: 1 }}>
				<p>
					<b>{row.data.title}</b>
				</p>
				<p className="muted">
					{mine ? 'あなたのボード' : `${owner?.name ?? '…'}さん`}　
					{row.data.lastActivityAt.toDate().toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })} 更新
				</p>
			</div>
		</div>
	)
}

// 公開ホワイトボードの一覧。つくった人だけが書ける。ログインしている人は、誰でも見られて、コメントできる。
export function Boards() {
	const { userId } = useAuth()
	const navigate = useNavigate()
	const { boards, error } = usePublicWhiteboards()
	const [title, setTitle] = useState('')
	const [busy, setBusy] = useState(false)
	const [formError, setFormError] = useState<string | null>(null)

	const sorted = [...(boards ?? [])].sort((a, b) => b.data.lastActivityAt.toMillis() - a.data.lastActivityAt.toMillis())
	const mine = sorted.filter((b) => b.data.ownerId === userId)
	const others = sorted.filter((b) => b.data.ownerId !== userId)

	const create = async () => {
		setBusy(true)
		setFormError(null)
		try {
			const { boardId } = await createWhiteboard(title)
			navigate(`/b/${boardId}`)
		} catch (e) {
			setFormError(e instanceof ApiError ? e.message : 'ボードをつくれませんでした')
			setBusy(false)
		}
	}

	return (
		<>
			<Header />
			<main className="page">
				<section className="card">
					<h2>公開ホワイトボードをつくる</h2>
					<p className="muted">
						自分だけが書けて、ログインしている人なら、誰でも見られるボードです。見る人は、コメントできます。
					</p>
					<div className="form" style={{ marginTop: 8 }}>
						<label>
							<span className="label">名前（{LIMITS.boardTitleMaxChars}文字まで）</span>
							<input
								className="input"
								value={title}
								maxLength={LIMITS.boardTitleMaxChars}
								onChange={(e) => setTitle(e.target.value)}
								placeholder="例：二次関数のまとめ"
							/>
						</label>
						{formError && <p className="error">{formError}</p>}
						<p>
							<button className="btn" disabled={busy || !title.trim()} onClick={create}>
								{busy ? 'つくっています…' : 'つくる'}
							</button>
						</p>
					</div>
				</section>

				{error && <p className="error">ボードを読み込めませんでした。</p>}
				{!error && boards === null && <LoadingOverlay text="公開ホワイトボードを読み込んでいます｡" percent={30} ceiling={85} />}

				{boards && (
					<section className="card">
						<h2>
							あなたのボード <span className="muted">{mine.length}/{LIMITS.maxWhiteboardsPerUser}</span>
						</h2>
						{mine.length === 0 && <p className="muted">まだありません。</p>}
						{mine.map((b) => (
							<BoardItem key={b.id} row={b} mine />
						))}
					</section>
				)}

				{boards && (
					<section className="card">
						<h2>みんなのボード</h2>
						{others.length === 0 && <p className="muted">まだ、ほかの人のボードはありません。</p>}
						{others.map((b) => (
							<BoardItem key={b.id} row={b} mine={false} />
						))}
					</section>
				)}
			</main>
		</>
	)
}
