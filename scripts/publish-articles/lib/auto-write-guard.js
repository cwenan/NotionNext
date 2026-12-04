'use strict'

/**
 * 持久化错误边界（v4-C2 A2）。
 *
 * 问题：sync/publish 里对 journal/state 的保存失败会被普通业务 catch 转成
 * SyncBlockedError，safePersist 甚至会直接吞掉；runner 原先只看到「文章级失败」，
 * 于是把该篇落成 blocked 后继续发布下一篇。只要队列/state/journal 任一落盘失败，
 * 本轮的远端 mutation 边界就已经不可信，必须整轮停止。
 *
 * 方案：不靠错误消息子串猜测。runner 为本轮创建的 queue/state/journal 实例包一层
 * save 守卫；只要任意一次落盘抛错，就在带外（guard.fault）登记故障：
 *   1. 原错误仍按原样抛给下层，保持 sync 既有的错误语义；
 *   2. 该轮任何后续落盘都被拒绝（不会再写回队列 / 继续追加）；
 *   3. runner 在业务 catch 与每个远端 mutation 边界检查 guard，一旦已登记故障就抛出
 *      不可被业务 catch 降级的 PersistenceError，中止整轮。
 *
 * guard 是本轮局部对象，不做跨轮/跨进程的全局单例，避免并发 runner 相互污染。
 */

const BRAND = Symbol.for('article-auto.persistence-error')

class PersistenceError extends Error {
  constructor(cause, meta = {}) {
    const detail = cause && cause.message ? cause.message : 'unknown persistence failure'
    super(`${meta.kind || 'persistence'} 落盘失败：${detail}；本轮立即停止，禁止继续远端写入`)
    this.name = 'PersistenceError'
    this.code = 'persistence.aborted'
    this.kind = meta.kind || null
    this.cause = cause || null
    this[BRAND] = true
  }
}

function isPersistenceError(error) {
  return Boolean(error && error[BRAND] === true)
}

function createPersistenceGuard() {
  let fault = null
  let faultedBy = null
  const errors = []

  const guard = {
    get fault() {
      return fault
    },
    get faultedBy() {
      return faultedBy
    },
    isFaulted() {
      return fault !== null
    },
    record(kind, error) {
      errors.push({ kind, error })
      if (!fault) {
        fault = error || new Error(`${kind} unknown persistence failure`)
        faultedBy = kind
      }
      return fault
    },
    // 由 runner 在业务 catch / mutation 边界调用：已登记故障时抛出不可降级的错误。
    abort(context) {
      return new PersistenceError(fault, { kind: `${context}:${faultedBy || 'persistence'}` })
    },
    failIfFaulted(context) {
      if (fault) throw guard.abort(context)
    },
    // 包裹 store 的 save：已故障时拒绝任何后续落盘；首次失败登记后原样抛出，
    // 让下层仍能按自己的语义处理（例如 SyncBlockedError），但 guard 已留下证据。
    protect(kind, target, method = 'save') {
      const original = target[method].bind(target)
      target[method] = function protectedPersistence(...args) {
        if (guard.isFaulted()) {
          throw new PersistenceError(fault, { kind: `${kind}:suppressed-after-fault` })
        }
        try {
          return original(...args)
        } catch (error) {
          guard.record(kind, error)
          throw error
        }
      }
      return target
    }
  }

  return guard
}

module.exports = { PersistenceError, isPersistenceError, createPersistenceGuard }
