import { Tldraw } from 'tldraw'
import 'tldraw/tldraw.css'
import { FullScreen } from '../components/FullScreen'
import { TLDRAW_LICENSE_KEY } from '../config'

/**
 * アカウントなしの、試し書きのボード。サーバーにはつながず、描いたものは、この端末の中だけに置く（ページを閉じると、消える）。
 * 画像の貼り付けは、端末の中で扱われ、アップロードしない。書き出し（ダウンロード）は、ボードのメニューから使える。
 */
export function TrialBoard({ onLogin }: { onLogin: () => void }) {
	return (
		<FullScreen guest onLogin={onLogin}>
			<div className="fs-main">
				<div className="fs-board">
					<div className="board-wrap">
						<Tldraw licenseKey={TLDRAW_LICENSE_KEY} />
					</div>
				</div>
				{/* ボードの隅の、小さな注意書き */}
				<div className="trial-note">
					おためし中・保存されません　
					<button className="trial-login" onClick={onLogin}>
						ログイン
					</button>
				</div>
			</div>
		</FullScreen>
	)
}
