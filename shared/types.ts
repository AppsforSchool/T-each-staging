// Firestoreに保存するデータの形。画面（src）とWorker（worker）の両方から読み込む。
// 時刻の型は、画面では Firestore の Timestamp、Workerでは Date になるため、型引数 T で切り替える。
//   画面：SessionDoc<Timestamp>   Worker：SessionDoc<Date>

/** 依頼とセッションの状態。
 *  requested：依頼済み（先生の返答待ち）  active：承認済み・活動中
 *  declined ：拒否された（自動拒否を含む）  ended：終了（取り下げを含む） */
export type SessionStatus = 'requested' | 'active' | 'declined' | 'ended'

/** 依頼時に保存する、元の問題のスナップショット。元の問題が、あとで編集・削除されても残る。 */
export type SessionSource<T = Date> = {
	problemId: string | null // 問題投稿サイトの問題ID（参照用。内容の正しさは確認しない）
	text: string // 問題文
	comment: string // 依頼者のコメント
	imageUrls: string[] // 引き継いだ画像（ImgBB）と、依頼時に追加した画像のURL
	createdAt?: T
}

/** teach_sessions/{sessionId} — 参加者だけが読める。書き込みは基本的にWorkerだけ。 */
export type SessionDoc<T = Date> = {
	requesterId: string // 依頼した人（users_random のID）
	tutorId: string // 依頼された人
	memberIds: [string, string] // [requesterId, tutorId]。ルールでの参加者の判定と、一覧の検索（array-contains）に使う

	status: SessionStatus
	source: SessionSource<T>

	createdAt: T
	updatedAt: T
	/** 最後に、チャット・通話・ボード編集があった時刻。active の自動終了の基準。 */
	lastActivityAt: T
	lastMessageAt: T | null
	/** 最後のメッセージ（システムメッセージを含む）を送った人。一覧の「新着」の判定に使う。古いデータには無い（null として扱う）。 */
	lastMessageBy: string | null
	/** 参加者ごとの既読時刻。自分の分だけ、画面から書き込める。 */
	lastRead: Record<string, T>

	/** 承認された時刻。これがあるセッションだけ、終了後に再開できる。 */
	approvedAt: T | null
	declinedAt: T | null
	declineReason: string | null
	autoDeclined: boolean
	endedAt: T | null
	endedBy: string | null // 手動終了・取り下げをした人。自動終了のときは null
	autoEnded: boolean
	/** 削除予定日。ended / declined になったときに設定し、再開したら null に戻す。 */
	deleteAt: T | null

	boardInitialized: boolean // ボードの初期配置が済んだか（二重配置の防止）
	imageCount: number // このセッションで追加した画像の枚数（上限の判定用）

	/** 直近の通話の状態。Workerだけが書く。一度も通話していないセッションには無い（null として扱う）。 */
	call?: CallState<T> | null
}

/** 通話の状態。ringing：呼び出し中（最大60秒） connected：通話中
 *  終端：ended（終了）／rejected（拒否）／missed（時間切れ）／canceled（発信者の取り消し）／busy（話中） */
export type CallStatus = 'ringing' | 'connected' | 'ended' | 'rejected' | 'missed' | 'canceled' | 'busy'

export type CallState<T = Date> = {
	id: string // 通話ごとのID。シグナリング（signals）の絞り込みに使う
	status: CallStatus
	callerId: string
	calleeId: string
	startedAt: T
	answeredAt: T | null
	endedAt: T | null
	endedBy: string | null
	endReason: 'disconnected' | null // 再接続できずに終了したとき
	/** 通話中に、参加者の画面が定期的に更新する。これが長く止まった通話は、放置されたものとして扱う。 */
	lastPingAt: T
	/** いまミュートにしている人（ユーザーID）。相手の画面に、ミュートの表示を出すために共有する。無ければ、誰もミュートにしていない */
	mutedIds?: string[]
}

/** teach_sessions/{sessionId}/signals/{signalId} — WebRTCの接続情報。参加者が作成のみ可能（更新・削除は不可）。 */
export type SignalDoc<T = Date> = {
	callId: string
	from: string
	to: string
	type: 'sdp' | 'ice' | 'restart'
	data: string // JSON文字列（sdp: RTCSessionDescriptionInit／ice: RTCIceCandidateInit／restart: {}）
	createdAt: T
}

/** システムメッセージの種類。チャットに、出来事として表示する。 */
export type SystemKind =
	| 'approved'
	| 'declined'
	| 'autoDeclined'
	| 'withdrawn'
	| 'ended'
	| 'autoEnded'
	| 'resumed'
	| 'missedCall'
	| 'callEnded'
	| 'callDisconnected'
	| 'memberJoined' // ルーム：招待を承認して、参加した
	| 'memberDeclined' // ルーム：招待を辞退した
	| 'memberLeft' // ルーム：グループから退出した

/** teach_sessions/{sessionId}/messages/{messageId} — 書き込みはWorkerだけ（偽造できない）。 */
export type MessageDoc<T = Date> = {
	type: 'message' | 'system'
	senderId: string | null // system のときは null
	text: string
	kind: SystemKind | null // type が system のときだけ
	mentions?: string[] // 将来の自習室で、呼びかけの通知に使う余地
	createdAt: T
}

/** teach_sessions/{sessionId}/secrets/images — ルールで一切許可しない。Workerだけが読み書きする。
 *  ImgBBの delete_url は、持っていれば誰でも画像を削除できるため、参加者が読める文書には置かない。 */
export type SessionSecrets = {
	images: { url: string; deleteUrl: string; addedBy: string; addedAt: Date }[]
}

// ===================================================================================
// ルーム（メンバー制）。1対1の「依頼→セッション」とは別の仕組み。依頼ごとには、つくらない。
//   個人（direct）：2人。同じ2人の組み合わせには、ルームが1つだけ。削除も退出もない。
//   グループ（group）：ホスト＋2人以上。ホストが削除でき、メンバーは退出できる。
// 招待された人は、承認するまで、中身（チャット・ボード）を見られない。承認すると、過去の分も含めて見られる。
// ===================================================================================

export type RoomType = 'direct' | 'group'

/** グループ通話の参加者。joinId は、参加のたびに新しくなる（入り直した人の、古い接続と混ざらないようにするため） */
export type GroupCallParticipant<T = Date> = { userId: string; joinId: string; joinedAt: T; lastPingAt: T; muted?: boolean }

/** グループの通話の状態（teach_rooms/{roomId}.call）。Workerだけが書く。参加者が全員いなくなると、endedAt が入る。
 *  参加者の画面は、30秒おきに lastPingAt を更新する。90秒以上止まった参加者は、いなくなったものとして扱う。 */
export type GroupCallState<T = Date> = {
	id: string
	startedBy: string
	startedAt: T
	endedAt: T | null
	participants: GroupCallParticipant<T>[]
}

/** teach_rooms/{roomId} — 書き込みはWorkerだけ（画面が書けるのは、自分の既読時刻 lastRead と、活動時刻だけ）。 */
export type RoomDoc<T = Date> = {
	type: RoomType
	name: string // グループの名前。個人は ''（相手の名前を表示する）
	hostId: string // 始めた人。グループの削除ができる
	memberIds: string[] // 参加している人（ホストを含む）。中身を見られる
	invitedIds: string[] // 招待中（返事待ち）
	declinedIds: string[] // 辞退した人（一覧からは、消える）
	/** memberIds + invitedIds。一覧の取得とルールに使う（辞退・退出した人は、含めない） */
	visibleIds: string[]
	/** 個人のみ：2人のIDを、並べて「__」でつないだもの（同じ2人のルームを、1つに保つため）。グループは null */
	directKey: string | null
	createdAt: T
	updatedAt: T
	lastActivityAt: T
	lastMessageAt: T | null
	lastMessageBy: string | null
	/** 自分の既読時刻（ユーザーID → 時刻）。本人だけが、自分の分を、現在時刻にできる */
	lastRead: Record<string, T>
	/** グループの通話の状態。一度も通話していないルームには無い（null として扱う） */
	call?: GroupCallState<T> | null
}

// ===================================================================================
// ボード（1人が持つ、1枚のホワイトボード）。ルームのボードとは別のもの。
//   kind：'whiteboard'（公開ホワイトボード）／'memo'（メモ。将来。1人だけの非公開ボード）
//   visibility：'public'（ログインしている人なら、誰でも見られる）／'private'（本人だけ）
// 2つを別の項目に分けているのは、あとから「メモ」を足しても、公開ホワイトボードと混ざらないようにするため。
// 公開ホワイトボードは、kind が 'whiteboard'、visibility が 'public'。編集できるのは、つくった人だけ。
// ===================================================================================

export type BoardKind = 'whiteboard' | 'memo'
export type BoardVisibility = 'public' | 'private'

/** teach_boards/{boardId} — 書き込みはWorkerだけ（画面が書けるのは、つくった人の活動時刻 lastActivityAt のみ）。 */
export type BoardDoc<T = Date> = {
	kind: BoardKind
	visibility: BoardVisibility
	title: string
	ownerId: string
	createdAt: T
	updatedAt: T
	lastActivityAt: T
	lastMessageAt: T | null
	lastMessageBy: string | null
}

/** 自動処理（M7）の結果。POST /api/admin/cleanup の返り値と、teach_system/lastCleanup の中身 */
export type CleanupCounts = { autoDeclined: number; autoEnded: number; deleted: number; uploadsCleaned: number }
export type CleanupReport = {
	dryRun: boolean
	ranAt: string
	found: CleanupCounts // 対象になった件数
	done: CleanupCounts // 実際に処理した件数
	budgetExhausted: boolean // 外部通信の回数の上限に達して、翌日に回したか
	errors: string[]
}

/** 意見・要望（teach_feedback/{id}）。書き込み・読み取りは、Workerだけ。管理者は、Worker経由で、一覧を見られる。 */
export type FeedbackItem = {
	id: string
	userId: string
	text: string
	createdAt: string // ISO形式の日時
}

/** お知らせ（teach_notices/{id}）。書き込み・読み取りは、Workerだけ。 */
export type NoticeItem = {
	id: string
	title: string // 空のこともある
	text: string
	createdAt: string // ISO形式の日時
	updateButton?: boolean // true なら、「最新バージョンに更新」ボタンを付けて表示する
}

/** 受け取ったお知らせの一覧。seenAt は、自分が「見た」と記録した、いちばん新しいお知らせの日時（まだなら null） */
export type NoticeListResult = { items: NoticeItem[]; seenAt: string | null }

/** 管理者が見る、送信済みのお知らせ。audience が 'all' なら全員、'some' なら targetIds の人だけ */
export type SentNoticeItem = NoticeItem & { audience: 'all' | 'some'; targetIds: string[]; createdBy: string }

/** 管理者用：利用者ごとの「ここまで見た」日時。{ ユーザーID: ISO形式の日時 }。記録のない人は、含まれない */
export type NoticeSeenMap = Record<string, string>

/** 未ログインの人からの依頼（teach_guest_requests/{id}）の状態 */
export type GuestRequestStatus = 'requested' | 'approved' | 'declined' | 'expired'

/** 未ログインの人が、依頼の相手として選べる人（受け付けている人だけ。名前のみ） */
export type GuestTutor = { id: string; name: string }

/** 未ログインの人が見る、自分の依頼の状況 */
export type GuestRequestView = {
	status: GuestRequestStatus
	tutorName: string
	guestName: string // 依頼に書いた呼び名（ボードのカーソルに出す）
	summary: string // 問題文の、最初の30文字（複数の依頼を見分けるため）
	createdAt: string
	expiresAt: string
	/** 承諾されていて、ボードを使える期間内か */
	boardOpen: boolean
	boardExpiresAt: string | null
}

/** 受け取った人（相手）が見る、外部（未ログイン）からの依頼 */
export type GuestRequestForTutor = { id: string; guestName: string; text: string; comment: string; imageUrls: string[]; createdAt: string }

/** 承諾した、外部（未ログイン）の人とのボード（期限内のもの） */
export type GuestActiveForTutor = { id: string; guestName: string; boardExpiresAt: string }
