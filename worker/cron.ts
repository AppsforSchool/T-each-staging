import type { IRequest } from 'itty-router'
import { LIMITS } from '../shared/limits'
import type { CleanupCounts, CleanupReport } from '../shared/types'
import { type BoardEnv, deleteBoardData, kickBoard } from './board'
import type { FsData, FsDoc, FsOp } from './firestore'
import { fsBatch, fsGet, fsQuery } from './firestore'
import { fail } from './http'
import { pushToUsers, type PushEnv } from './push'

// ★ 自動処理（M7）。毎日1回、Cron Triggers から呼ばれる（wrangler.toml の [triggers]）。管理者は、手動でも実行できる。
//   ・自動拒否：返答のない依頼（requested）が、作成から30日（仮）で、拒否扱いになる
//   ・自動終了：動きのない進行中のセッション（active）が、最終更新から30日（仮）で、終了する
//   ・削除：終了・拒否のセッションが、削除予定の日（deleteAt）を過ぎたら、ボード→メッセージなど→セッション文書の順に消す
//   ・整理：依頼に付けられなかった、古いアップロードの記録を消す（ImgBBの画像は、消さない）
//
//   ★ どの処理も、何度実行しても、同じ結果になるように書いてある（途中で失敗しても、翌日、続きをやり直せる）。
//   ★ 無料プランは、1回の実行で使える外部通信（Firestore・Durable Objectへの呼び出し）が、50回まで。
//     そのため、使った回数を数え（Budget）、足りなくなったら、そこで止めて、残りを翌日に回す。
//   ※ グループ（teach_rooms）と公開ホワイトボード（teach_boards）は、自動では削除しない（つくった人が、削除する）。

export type CronEnv = BoardEnv & PushEnv

const DAY = 86_400_000
const SYSTEM = 'system' // 自動処理が出すシステムメッセージの、送信者

type Counts = CleanupCounts

class Budget {
	constructor(private left: number) {}
	take(n = 1): boolean {
		if (this.left < n) return false
		this.left -= n
		return true
	}
}

const asDate = (v: unknown): Date | null => (v instanceof Date ? v : null)
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200)
// 同時に、利用者が操作した（更新の前提が崩れた）場合は、失敗ではなく、見送り（翌日に、あらためて判断する）
const isConflict = (e: unknown) => /FAILED_PRECONDITION|ABORTED|\b(409|412)\b/.test(msg(e))

const systemMessage = (sessionId: string, kind: 'autoDeclined' | 'autoEnded', now: Date): FsOp => ({
	type: 'create',
	path: `teach_sessions/${sessionId}/messages/${crypto.randomUUID()}`,
	data: { type: 'system', senderId: SYSTEM, text: '', kind, createdAt: now },
})

export async function runDailyCleanup(env: CronEnv, options: { dryRun?: boolean } = {}): Promise<CleanupReport> {
	const dryRun = options.dryRun === true
	const now = new Date()
	const nowMs = now.getTime()
	// 管理者への通知・記録のために、数回分を、残しておく
	const budget = new Budget(LIMITS.cronSubrequestBudget - 4)
	const found: Counts = { autoDeclined: 0, autoEnded: 0, deleted: 0, uploadsCleaned: 0 }
	const done: Counts = { autoDeclined: 0, autoEnded: 0, deleted: 0, uploadsCleaned: 0 }
	const errors: string[] = []
	let budgetExhausted = false
	const fail1 = (label: string, e: unknown) => {
		console.error(label, e)
		if (!isConflict(e)) errors.push(`${label}: ${msg(e)}`)
	}

	// ---- 対象を探す（等しい条件で取って、日付の比較は、ここ（メモリ上）で行う。インデックスを増やさないため） ----
	const load = async (status: string): Promise<FsDoc[]> => {
		if (!budget.take()) {
			budgetExhausted = true
			return []
		}
		try {
			return await fsQuery(env, 'teach_sessions', [['status', status]], 300)
		} catch (e) {
			fail1(`query ${status}`, e)
			return []
		}
	}
	const [requested, active, ended, declined] = [await load('requested'), await load('active'), await load('ended'), await load('declined')]

	const toDecline = requested.filter((d) => {
		const c = asDate(d.data.createdAt)
		return !!c && nowMs - c.getTime() >= LIMITS.autoDeclineDays * DAY
	})
	const toEnd = active.filter((d) => {
		const last = asDate(d.data.lastActivityAt) ?? asDate(d.data.approvedAt) ?? asDate(d.data.createdAt)
		return !!last && nowMs - last.getTime() >= LIMITS.autoEndDays * DAY
	})
	const toDelete = [...ended, ...declined].filter((d) => {
		const del = asDate(d.data.deleteAt)
		return !!del && del.getTime() <= nowMs
	})
	found.autoDeclined = toDecline.length
	found.autoEnded = toEnd.length
	found.deleted = toDelete.length

	// 依頼に付けられなかった、古いアップロードの記録
	let staleUploads: FsDoc[] = []
	if (budget.take()) {
		try {
			const unattached = await fsQuery(env, 'teach_uploads', [['sessionId', null]], 400)
			staleUploads = unattached.filter((d) => {
				const c = asDate(d.data.createdAt)
				return !!c && nowMs - c.getTime() >= LIMITS.unattachedUploadHours * 3_600_000
			})
		} catch (e) {
			fail1('query uploads', e)
		}
	} else budgetExhausted = true
	found.uploadsCleaned = staleUploads.length

	if (dryRun) return { dryRun, ranAt: now.toISOString(), found, done, budgetExhausted, errors }

	const deleteAt = new Date(nowMs + LIMITS.autoDeleteDays * DAY)

	// ---- 1. 自動拒否 ----
	for (const d of toDecline) {
		if (!budget.take()) {
			budgetExhausted = true
			break
		}
		try {
			await fsBatch(env, [
				{
					type: 'set',
					path: `teach_sessions/${d.id}`,
					data: {
						status: 'declined',
						declinedAt: now,
						declineReason: null,
						autoDeclined: true,
						deleteAt,
						updatedAt: now,
						lastMessageAt: now,
						lastMessageBy: SYSTEM,
					},
					ifUpdateTime: d.updateTime, // 同時に、利用者が操作していたら、失敗させる（見送る）
				},
				systemMessage(d.id, 'autoDeclined', now),
			])
			done.autoDeclined++
		} catch (e) {
			fail1(`autoDecline ${d.id}`, e)
		}
	}

	// ---- 2. 自動終了 ----
	for (const d of toEnd) {
		if (!budget.take()) {
			budgetExhausted = true
			break
		}
		const data: FsData = {
			status: 'ended',
			endedAt: now,
			endedBy: null,
			autoEnded: true,
			deleteAt,
			updatedAt: now,
			lastMessageAt: now,
			lastMessageBy: SYSTEM,
		}
		// 呼び出し中・通話中のまま残っていたら、通話も終わらせる
		const call = d.data.call as { status?: string } | null | undefined
		if (call && (call.status === 'ringing' || call.status === 'connected'))
			data.call = { ...call, status: call.status === 'ringing' ? 'canceled' : 'ended', endedAt: now, endedBy: null }
		try {
			await fsBatch(env, [
				{ type: 'set', path: `teach_sessions/${d.id}`, data, ifUpdateTime: d.updateTime },
				systemMessage(d.id, 'autoEnded', now),
			])
			done.autoEnded++
		} catch (e) {
			fail1(`autoEnd ${d.id}`, e)
			continue
		}
		// 権限が変わる（読み取り専用になる）ので、接続中のボードを切る。失敗しても、処理は続ける
		if (d.data.boardInitialized === true && budget.take()) await kickBoard(env, d.id)
	}

	// ---- 3. 削除（外側から順に：ボード → メッセージ・接続情報・画像の記録 → セッション文書を最後に） ----
	for (const d of toDelete) {
		const needsBoard = d.data.boardInitialized === true
		// ボード（1）＋メッセージの一覧（1）＋接続情報の一覧（1）＋まとめて削除（1）
		if (!budget.take(needsBoard ? 4 : 3)) {
			budgetExhausted = true
			break
		}
		try {
			if (needsBoard) await deleteBoardData(env, d.id)
			const messages = await fsQuery(env, 'messages', [], 400, `teach_sessions/${d.id}`)
			const signals = await fsQuery(env, 'signals', [], 100, `teach_sessions/${d.id}`)
			const ops: FsOp[] = [
				...messages.map((m): FsOp => ({ type: 'delete', path: `teach_sessions/${d.id}/messages/${m.id}` })),
				...signals.map((m): FsOp => ({ type: 'delete', path: `teach_sessions/${d.id}/signals/${m.id}` })),
				{ type: 'delete', path: `teach_sessions/${d.id}/secrets/images` }, // 存在しなくても、エラーにならない
			]
			// 取り切れていないかもしれないとき（上限の件数ちょうど）は、セッション文書を残して、翌日に続ける
			const complete = messages.length < 400 && signals.length < 100
			if (complete) ops.push({ type: 'delete', path: `teach_sessions/${d.id}` }) // 1回の書き込みなので、すべて成功するか、すべて失敗する
			await fsBatch(env, ops)
			if (complete) done.deleted++
		} catch (e) {
			fail1(`delete ${d.id}`, e)
		}
	}

	// ---- 4. 古いアップロードの記録の整理（ImgBBの画像は、消さない） ----
	if (staleUploads.length > 0) {
		if (budget.take()) {
			try {
				await fsBatch(
					env,
					staleUploads.map((u): FsOp => ({ type: 'delete', path: `teach_uploads/${u.id}` }))
				)
				done.uploadsCleaned = staleUploads.length
			} catch (e) {
				fail1('cleanup uploads', e)
			}
		} else budgetExhausted = true
	}

	const report: CleanupReport = { dryRun, ranAt: now.toISOString(), found, done, budgetExhausted, errors: errors.slice(0, 20) }

	// ---- 記録と、失敗の通知 ----
	// 結果は、teach_system/lastCleanup に残す（画面からは読めない。Firebaseコンソールで見られる）
	try {
		await fsBatch(env, [{ type: 'set', path: 'teach_system/lastCleanup', data: report as unknown as FsData }])
	} catch (e) {
		console.error('write cleanup log failed', e)
	}
	if (errors.length > 0) {
		try {
			const admins = await fsQuery(env, 'users_random', [['isAdmin', true]], 20)
			await pushToUsers(env, admins.map((a) => a.id), 'T-eachの自動処理で、失敗がありました', `${errors.length}件の失敗があります。詳しくは、ログを確認してください。`)
		} catch (e) {
			console.error('notify admins failed', e)
		}
	}
	console.log('cleanup report', JSON.stringify(report))
	return report
}

/** POST /api/admin/cleanup — 管理者が、自動処理を、手動で実行する（{ dryRun: true } なら、対象の確認だけ） */
export async function adminCleanup(request: IRequest, env: CronEnv, who: { userId: string }): Promise<Response> {
	const me = await fsGet(env, `users_random/${who.userId}`)
	if (me?.data.isAdmin !== true) return fail(403, 'forbidden', '管理者だけが、実行できます')
	const body = (await request.json().catch(() => ({}))) as { dryRun?: unknown }
	const report = await runDailyCleanup(env, { dryRun: body.dryRun !== false }) // 指定がなければ、確認だけ（安全側）
	return Response.json(report)
}
