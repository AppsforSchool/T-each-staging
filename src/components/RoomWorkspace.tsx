import type { Timestamp } from 'firebase/firestore'
import { useState } from 'react'
import type { RoomDoc } from '../../shared/types'
import { useAuth } from '../auth'
import { colorForUser, isUnread } from '../lib/rooms'
import { Board } from './Board'
import { Chat } from './Chat'
import { useMedia } from './Workspace'

/** ルームのボードとチャットの配置。広い画面は左右、狭い画面（スマートフォン）は、タブで切り替える。 */
export function RoomWorkspace({ roomId, room }: { roomId: string; room: RoomDoc<Timestamp> }) {
	const { userId } = useAuth()
	const wide = useMedia('(min-width: 900px)')
	const [tab, setTab] = useState<'board' | 'chat'>('board')
	const myRead = userId ? room.lastRead?.[userId] : undefined

	const board = <Board sessionId={roomId} scope="rooms" color={colorForUser(userId ?? '')} />
	const chat = (active: boolean) => <Chat sessionId={roomId} scope="rooms" myLastRead={myRead} canSend active={active} />

	if (wide)
		return (
			<div className="workspace wide">
				<div className="ws-board">{board}</div>
				<div className="ws-chat">{chat(true)}</div>
			</div>
		)

	// 狭い画面：どちらも表示したままにして（ボードの再接続を避ける）、見えるほうだけを切り替える
	return (
		<div className="workspace">
			<div className="ws-tabs">
				<button className={tab === 'board' ? 'on' : ''} onClick={() => setTab('board')}>
					ボード
				</button>
				<button className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}>
					チャット{tab !== 'chat' && isUnread(room, userId) && <span className="dot" />}
				</button>
			</div>
			<div className="ws-pane" style={{ display: tab === 'board' ? 'block' : 'none' }}>
				{board}
			</div>
			<div className="ws-pane" style={{ display: tab === 'chat' ? 'block' : 'none' }}>
				{chat(tab === 'chat')}
			</div>
		</div>
	)
}
