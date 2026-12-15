import './segmented.css'

export type TabItem<T extends string> = { id: T; label: string; badge?: boolean }

/**
 * iOS風のセグメントコントロール（高校見学のホームの「個人／グループ」と同じ作り）。選ばれた項目の下を、白い丸が、すべって動く。
 * badge が true の項目には、赤い丸（未読・要対応の印）が出る。
 */
export function SegmentedTabs<T extends string>({
	items,
	active,
	onChange,
	tourId,
}: {
	items: TabItem<T>[]
	active: T
	onChange: (id: T) => void
	/** ツアーで光らせるための目印（data-tour） */
	tourId?: string
}) {
	const index = Math.max(0, items.findIndex((i) => i.id === active))
	return (
		<div className="segmented-control" role="tablist" data-tour={tourId} style={{ ['--seg-count' as string]: items.length, ['--seg-index' as string]: index }}>
			<span className="segmented-thumb" />
			{items.map((i) => (
				<button key={i.id} type="button" role="tab" aria-selected={i.id === active} className={`segmented-item ${i.id === active ? 'active' : ''}`} onClick={() => onChange(i.id)}>
					{i.label}
					{i.badge && <span className="tab-badge" />}
				</button>
			))}
		</div>
	)
}
