import { useEffect, useRef, useState } from 'react'
import { endTour, nextTourStep, prevTourStep, useTourState } from '../lib/tour'
import './tour.css'

type Rect = { top: number; left: number; width: number; height: number }

/**
 * ツアーの表示。光らせる部品のまわりを明るくして、そのほかを暗くし、横に説明を出す。
 * 部品の位置は、毎フレーム見て、追いかける（画面の幅の変化や、ポップアップの開閉に、ついていくため）。
 */
export function TourOverlay() {
	const t = useTourState()
	const [rect, setRect] = useState<Rect | null>(null)
	const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
	const tipRef = useRef<HTMLDivElement>(null)
	const step = t ? t.steps[t.index] : null

	useEffect(() => {
		if (!step) {
			setRect(null)
			return
		}
		let raf = 0
		let last = ''
		const tick = () => {
			const el = document.querySelector(step.target)
			if (!el) {
				setRect(null)
			} else {
				const r = el.getBoundingClientRect()
				const key = `${r.top}|${r.left}|${r.width}|${r.height}|${window.innerWidth}|${window.innerHeight}`
				if (key !== last) {
					last = key
					setRect({ top: r.top, left: r.left, width: r.width, height: r.height })
					setSize({ w: window.innerWidth, h: window.innerHeight })
				}
			}
			raf = requestAnimationFrame(tick)
		}
		tick()
		return () => cancelAnimationFrame(raf)
	}, [step])

	// 途中で、部品が消えたら、次の手順へ進む
	useEffect(() => {
		if (!t || rect !== null) return
		const timer = setTimeout(() => {
			if (!document.querySelector(t.steps[t.index].target)) nextTourStep()
		}, 600)
		return () => clearTimeout(timer)
	}, [t, rect])

	// キーボード：→／Enter で次へ、← で戻る、Esc でスキップ
	useEffect(() => {
		if (!t) return
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') endTour(true)
			else if (e.key === 'ArrowRight' || e.key === 'Enter') nextTourStep()
			else if (e.key === 'ArrowLeft') prevTourStep()
		}
		document.addEventListener('keydown', onKey)
		return () => document.removeEventListener('keydown', onKey)
	}, [t])

	if (!t || !step) return null
	const last = t.index === t.steps.length - 1
	const PAD = 6
	const tipW = Math.min(320, size.w - 24)

	// 説明の位置：部品の下（入らなければ上）。部品が画面の大半を占めるときは、画面の下に出す。
	let tipStyle: React.CSSProperties = { width: tipW, left: 12, bottom: 16 }
	if (rect) {
		const big = rect.height > size.h * 0.6
		const left = Math.min(Math.max(rect.left + rect.width / 2 - tipW / 2, 12), size.w - tipW - 12)
		if (big) tipStyle = { width: tipW, left: Math.max(12, (size.w - tipW) / 2), bottom: 16 }
		else if (rect.top + rect.height + PAD + 10 + 190 < size.h) tipStyle = { width: tipW, left, top: rect.top + rect.height + PAD + 10 }
		else tipStyle = { width: tipW, left, bottom: size.h - rect.top + PAD + 10 }
	}

	return (
		<div className="tour-layer" role="dialog" aria-modal="true" aria-label="使い方の案内">
			<div className="tour-backdrop" onClick={() => nextTourStep()} />
			{rect && (
				<div
					className="tour-spot"
					style={{ top: rect.top - PAD, left: rect.left - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }}
				/>
			)}
			<div className="tour-tip" ref={tipRef} style={tipStyle}>
				<p className="tour-count">
					{t.index + 1} / {t.steps.length}
				</p>
				<p className="tour-title">{step.title}</p>
				<p className="tour-text">{step.text}</p>
				<div className="tour-actions">
					<button className="tour-skip" onClick={() => endTour(true)}>
						スキップ
					</button>
					<span style={{ flex: 1 }} />
					{t.index > 0 && (
						<button className="btn ghost small" onClick={prevTourStep}>
							戻る
						</button>
					)}
					<button className="btn small" onClick={nextTourStep}>
						{last ? 'わかった' : '次へ'}
					</button>
				</div>
			</div>
		</div>
	)
}
