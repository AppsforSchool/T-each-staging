// 「このアカウントで続ける」を、この端末で、すでに押した（または、ここでログインした）アカウントの記録。
// 他のサイトでログイン済みの人が、T-eachを初めて開いたときだけ、確認を出すために使う。アカウントごとに記録する
// （共用の端末で、別の人のアカウントのまま入らないようにするため）。
const key = (userId: string) => `teach:continued:${userId}`

export function hasContinued(userId: string): boolean {
	try {
		return localStorage.getItem(key(userId)) === '1'
	} catch {
		return true // 記録できない端末では、毎回、確認が出てしまうので、出さない
	}
}

export function markContinued(userId: string) {
	try {
		localStorage.setItem(key(userId), '1')
	} catch {
		// 保存できなくても、使える
	}
}
