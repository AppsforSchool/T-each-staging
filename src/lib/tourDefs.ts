import type { TourDef } from './tour'

// ★ 各画面のツアーの内容。target は、画面の部品につけた目印（data-tour="…"）。画面にない部品は、自動で飛ばす。

export const HOME_TOUR: TourDef = {
	id: 'home',
	steps: [
		{ target: '[data-tour="logo"]', title: 'ホームに戻る', text: 'ロゴを押すと、どの画面からでも、ホームに戻れます。' },
		{
			target: '[data-tour="home-tabs"]',
			title: '3つのタブ',
			text: '「依頼」「グループ」「公開ホワイトボード」を、切り替えます。赤い丸は、承認待ちや新着の印です。',
		},
		{
			target: '[data-tour="create-btn"]',
			title: 'つくる',
			text: '依頼を送る、グループをつくる、公開ホワイトボードをつくる、は、ここから始めます（タブごとに、ボタンが変わります）。',
		},
		{
			target: '[data-tour="account"]',
			title: 'アカウント情報',
			text: 'プロフィールの確認と編集、この使い方の見返し、ログアウトは、ここからできます。',
		},
	],
}

export const SESSION_TOUR: TourDef = {
	id: 'session',
	steps: [
		{
			target: '[data-tour="title"]',
			title: '依頼の内容と操作',
			text: '相手の名前を押すと、依頼の内容や状態、終了・再開などの操作が出ます。',
		},
		{ target: '[data-tour="chat-toggle"]', title: 'チャット', text: 'チャットを開きます。開くと、上に「通話する」が出ます。' },
		{ target: '[data-tour="call"]', title: '通話', text: '進行中のセッションでは、ここから、声で話せます。' },
		{ target: '[data-tour="board"]', title: 'ボード', text: 'ここがボードです。2人で同じボードに、書いたり、画像を貼ったりできます。' },
	],
}

export const GROUP_TOUR: TourDef = {
	id: 'group',
	steps: [
		{
			target: '[data-tour="title"]',
			title: 'メンバーと操作',
			text: 'グループ名を押すと、メンバーの一覧が出ます。ここから、退出（ホストは、グループの削除）もできます。',
		},
		{ target: '[data-tour="chat-toggle"]', title: 'チャット', text: 'チャットを開閉します。メンバー全員に、メッセージが届きます。' },
		{ target: '[data-tour="board"]', title: 'ボード', text: 'ここがボードです。参加している人が、同じボードに書けます。' },
	],
}

export const boardTour = (isOwner: boolean): TourDef => ({
	id: 'board',
	steps: [
		{ target: '[data-tour="chat-toggle"]', title: 'コメント', text: 'コメントを開閉します。ボードを見た人は、ここから、コメントを送れます。' },
		...(isOwner
			? [{ target: '[data-tour="owner-actions"]', title: 'ボードの管理', text: '名前の変更と、ボードの削除ができます。' }]
			: []),
		{
			target: '[data-tour="board"]',
			title: 'ボード',
			text: isOwner ? 'ここがボードです。あなたのボードなので、自由に書けます。' : 'ここがボードです。このボードは、見るだけです。',
		},
	],
})
