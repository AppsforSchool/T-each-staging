// QRコードの読み取り（カメラ）。他のサイト（高校見学・問題投稿）と同じ、html5-qrcode を使う。
// ライブラリは、必要になったとき（QRのモーダルを開いたとき）に、1回だけ、読み込む（ふだんは、読み込まない）。
// バージョンは固定する（公開から2週間以上たった版）。

const SRC = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js'

type Html5QrcodeInstance = {
	start(
		camera: { facingMode: string },
		config: { fps: number; qrbox: { width: number; height: number } },
		onSuccess: (decodedText: string) => void,
		onError: (message: string) => void
	): Promise<unknown>
	stop(): Promise<unknown>
	clear(): void
}
declare global {
	interface Window {
		Html5Qrcode?: new (elementId: string) => Html5QrcodeInstance
	}
}

let loading: Promise<void> | null = null

function loadLibrary(): Promise<void> {
	if (window.Html5Qrcode) return Promise.resolve()
	if (!loading) {
		loading = new Promise<void>((resolve, reject) => {
			const s = document.createElement('script')
			s.src = SRC
			s.onload = () => resolve()
			s.onerror = () => {
				loading = null // 次回、やり直せるように
				reject(new Error('QRコードの読み取りの準備ができませんでした。通信を確認してください。'))
			}
			document.head.appendChild(s)
		})
	}
	return loading
}

export type QrScan = { stop: () => Promise<void> }

/**
 * 背面カメラを起動して、QRコードを読み取る。elementId の要素の中に、カメラの映像が出る。
 * 読み取れたら、自動で止めて、onDecoded を呼ぶ。止めるときは、戻り値の stop() を呼ぶ（何度呼んでも、よい）。
 */
export async function startQrScan(elementId: string, onDecoded: (text: string) => void): Promise<QrScan> {
	await loadLibrary()
	const Html5Qrcode = window.Html5Qrcode!
	const reader = new Html5Qrcode(elementId)
	let running = false
	let stopped = false
	const stop = async () => {
		if (stopped) return
		stopped = true
		if (running) {
			try {
				await reader.stop()
			} catch {
				// すでに止まっている
			}
			running = false
		}
		try {
			reader.clear()
		} catch {
			// 何もしない
		}
	}
	await reader.start(
		{ facingMode: 'environment' },
		{ fps: 10, qrbox: { width: 250, height: 250 } },
		(text) => {
			void stop()
			onDecoded(text)
		},
		() => {
			// QRが見つからない間は、ここが呼ばれ続ける（無視してよい）
		}
	)
	running = true
	// 起動の途中で、閉じられていたら、すぐ止める
	if (stopped) {
		stopped = false
		await stop()
	}
	return { stop }
}
