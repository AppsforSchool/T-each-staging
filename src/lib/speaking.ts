// ★ 話している人の検出。マイクの音と、通話相手の音声の「音量」を、Web Audio で測り、
//   一定以上の音量が続いているあいだ、「話している」とみなす（話し終わったあとも、0.35秒だけ、そのまま保つ＝ちらつき防止）。
//   音は、ここでは再生しない（測るだけ）。相手の音声の再生は、CallClient が行う。
//   ミュート中の人は、マイクの音が止まる（無音が送られる）ので、自然に「話していない」になる。

const THRESHOLD = 0.025 // 音量（0〜1）がこの値を超えたら、話している
const HOLD_MS = 350
const INTERVAL_MS = 100

type Entry = {
	src: MediaStreamAudioSourceNode
	analyser: AnalyserNode
	buf: Uint8Array<ArrayBuffer>
	lastAbove: number
	speaking: boolean
}

export class SpeakingMonitor {
	private ctx: AudioContext | null = null
	private entries = new Map<string, Entry>()
	private timer: ReturnType<typeof setInterval> | null = null
	private current = new Set<string>()
	private closed = false

	/** onChange：話している人の集まりが、変わったときに呼ばれる（変わらないときは、呼ばない） */
	constructor(private onChange: (speaking: ReadonlySet<string>) => void) {}

	private getContext(): AudioContext | null {
		if (this.ctx) return this.ctx
		const Ctor: typeof AudioContext | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
		if (!Ctor) return null // 対応していないブラウザでは、強調表示だけが出ない（通話は、そのまま使える）
		try {
			this.ctx = new Ctor()
		} catch {
			return null
		}
		return this.ctx
	}

	/** id（ユーザーIDなど）の音声を、測り始める。同じ id を、もう一度渡すと、差し替える */
	watch(id: string, stream: MediaStream) {
		if (this.closed || stream.getAudioTracks().length === 0) return
		const ctx = this.getContext()
		if (!ctx) return
		this.unwatch(id)
		try {
			if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
			const src = ctx.createMediaStreamSource(stream)
			const analyser = ctx.createAnalyser()
			analyser.fftSize = 512
			src.connect(analyser) // 出力には、つながない（測るだけ）
			this.entries.set(id, { src, analyser, buf: new Uint8Array(analyser.fftSize), lastAbove: 0, speaking: false })
			if (!this.timer) this.timer = setInterval(() => this.tick(), INTERVAL_MS)
		} catch {
			// 測れない場合は、その人の強調表示だけが出ない
		}
	}

	unwatch(id: string) {
		const e = this.entries.get(id)
		if (!e) return
		try {
			e.src.disconnect()
			e.analyser.disconnect()
		} catch {
			// すでに外れている
		}
		this.entries.delete(id)
		if (this.entries.size === 0 && this.timer) {
			clearInterval(this.timer)
			this.timer = null
		}
		this.emit()
	}

	/** 音の自動再生が許可されたあと（「音を出す」を押したあと）に、測定も再開する */
	resume() {
		if (this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => {})
	}

	close() {
		this.closed = true
		if (this.timer) clearInterval(this.timer)
		this.timer = null
		for (const id of [...this.entries.keys()]) this.unwatch(id)
		void this.ctx?.close().catch(() => {})
		this.ctx = null
	}

	private tick() {
		const now = Date.now()
		for (const e of this.entries.values()) {
			e.analyser.getByteTimeDomainData(e.buf)
			let sum = 0
			for (let i = 0; i < e.buf.length; i++) {
				const v = (e.buf[i] - 128) / 128
				sum += v * v
			}
			if (Math.sqrt(sum / e.buf.length) > THRESHOLD) e.lastAbove = now
			e.speaking = now - e.lastAbove < HOLD_MS
		}
		this.emit()
	}

	private emit() {
		const next = new Set<string>()
		for (const [id, e] of this.entries) if (e.speaking) next.add(id)
		if (next.size === this.current.size && [...next].every((id) => this.current.has(id))) return
		this.current = next
		this.onChange(next)
	}
}
