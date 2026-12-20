'use client'
import { useSyncExternalStore } from 'react'
import { isCaptureOffline } from './connection'

function subscribe(update: () => void): () => void {
  window.addEventListener('online', update)
  window.addEventListener('offline', update)
  return () => {
    window.removeEventListener('online', update)
    window.removeEventListener('offline', update)
  }
}
const snapshot = () => !isCaptureOffline()
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => true)
}
