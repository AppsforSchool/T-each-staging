import { doc, getDoc } from 'firebase/firestore'
import { db } from '../firebase'
import { hedged } from './hedged'

// プロフィールのアイコンの保存先（ImgBB）。他のサイトと同じ仕組み：
// APIキーは、Firestoreの system_keys/imgbb（apiKey）から取得して、画面から直接アップロードする。
let apiKeyCache: string | null = null

export async function uploadImageToImgbb(file: File): Promise<string> {
	if (!apiKeyCache) {
		const keyDoc = await hedged(() => getDoc(doc(db, 'system_keys', 'imgbb')))
		if (!keyDoc.exists()) throw new Error('APIキーの設定が見つかりません。セキュリティルールかドキュメントを確認してください。')
		apiKeyCache = keyDoc.data().apiKey as string
	}
	const formData = new FormData()
	formData.append('image', file)
	const res = await fetch(`https://api.imgbb.com/1/upload?key=${apiKeyCache}`, { method: 'POST', body: formData })
	const result = await res.json()
	if (!result.success) throw new Error('画像のアップロードに失敗しました。')
	return result.data.url as string
}
