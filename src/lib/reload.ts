// ★ 「最新バージョンに更新」。Ctrl+Shift+R（スーパーリロード）と、ほぼ同じ効果を出す。
//   ブラウザの仕組み上、ボタンから本物のスーパーリロードは実行できないため、
//   ①端末の保存領域（Cache Storage）を空にして、②URLに毎回違う目印（?r=時刻）を付けて開き直す（古い画面を、使い回させない）。
//   HashRouter なので、目印は「#」より前に付く（開いていたページは、そのまま）。
export async function reloadLatest(): Promise<void> {
	try {
		if ('caches' in window) {
			const keys = await caches.keys()
			await Promise.all(keys.map((k) => caches.delete(k)))
		}
	} catch {
		// 失敗しても、開き直しは行う
	}
	const url = new URL(window.location.href)
	url.searchParams.set('r', String(Date.now()))
	window.location.replace(url.toString())
}
