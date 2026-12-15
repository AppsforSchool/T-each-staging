import { useNavigate } from 'react-router-dom'
import { useEffectiveUserId } from '../lib/viewAs'
import { LIMITS } from '../../shared/limits'
import { useAuth } from '../auth'
import { type BoardRow } from '../lib/boards'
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

// 公開ホワイトボードの一覧（ホームの「公開ホワイトボード」タブの中身）。読み込みは、ホームが、先に済ませている。
// つくった人だけが書ける。ログインしている人は、誰でも見られて、コメントできる。
export function BoardsPanel({ boards, error }: { boards: BoardRow[] | null; error: boolean }) {
	const userId = useEffectiveUserId()
	const sorted = [...(boards ?? [])].sort((a, b) => b.data.lastActivityAt.toMillis() - a.data.lastActivityAt.toMillis())
	const mine = sorted.filter((b) => b.data.ownerId === userId)
	const others = sorted.filter((b) => b.data.ownerId !== userId)

	return (
		<>
			{error && <p className="error">ボードを読み込めませんでした。</p>}
			{boards && (
				<section className="card">
					<h2>
						あなたのボード{' '}
						<span className="muted">
							{mine.length}/{LIMITS.maxWhiteboardsPerUser}
						</span>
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
		</>
	)
}
