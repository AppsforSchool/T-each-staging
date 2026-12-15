/** アイコン。画像があれば画像、なければ、名前の頭文字を丸の中に出す（他のサイトと同じ見た目）。 */
export function Avatar({ name, imageUrl, size }: { name?: string; imageUrl?: string; size?: 'small' | 'large' }) {
	const cls = `avatar-circle ${size ?? ''}`
	if (imageUrl) return <img className={cls} src={imageUrl} alt={name ?? ''} />
	const initial = Array.from((name ?? '').trim())[0] || '?'
	return <div className={cls}>{initial}</div>
}
