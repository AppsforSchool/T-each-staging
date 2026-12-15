import { doc, serverTimestamp, updateDoc } from 'firebase/firestore'
import { useEffect } from 'react'
import { useAuth } from '../auth'
import { db } from '../firebase'
import { loadUser } from './users'

/**
 * T-eachを開いたときに、users_random/{自分} の teachLastOpenedAt を、現在時刻にする（ユーザー一覧の「最終確認」に出る）。
 * 問題投稿サイトなどの lastOpenedAt とは別の項目なので、T-eachを開いても、他のサイトの最終確認は、変わらない。
 *
 * ★ 注意：書き込みを、自分の情報の読み取りと、同時に出さない。
 *   書き込みの完了前に、読み取りが、端末内の一時的なデータ（書き込んだ項目だけ）を返すと、
 *   名前がIDになり、管理者の判定も外れてしまう。そのため、自分の情報を読み終えてから、書く。
 *   また、setDoc（なければ作る）でなく、updateDoc（あるものだけ更新する）を使い、項目だけの文書を作らない。
 * ログインのたびに1回だけ書く。失敗しても、T-eachの利用には影響させない。
 */
export function useRecordTeachOpened() {
	const { userId } = useAuth()
	useEffect(() => {
		if (!userId) return
		let alive = true
		loadUser(userId).then((u) => {
			if (!alive || u.loadFailed) return
			updateDoc(doc(db, 'users_random', userId), { teachLastOpenedAt: serverTimestamp() }).catch((e) =>
				console.warn('teachLastOpenedAt を記録できませんでした', e)
			)
		})
		return () => {
			alive = false
		}
	}, [userId])
}
