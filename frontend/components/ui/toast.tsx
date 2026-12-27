"use client"

import * as React from 'react'
import * as ToastPrimitive from '@radix-ui/react-toast'
import { cn } from '@/lib/utils'

const ToastProvider = ToastPrimitive.Provider

/** A toast's look, and a Notice's. */
export const TOAST_BOX =
  // pointer-events-auto: a modal dialog turns pointer events off on the
  // body, and a toast's Undo must still work over it.
  'pointer-events-auto rounded-xl border border-border [background:color-mix(in_oklab,var(--surface)_55%,transparent)] px-4 py-3 text-foreground shadow-2xl backdrop-blur-md'
export const TOAST_ERROR =
  'border-red-200/80 [background:color-mix(in_oklab,#fff1f2_78%,transparent)] text-ember-red dark:border-red-800/70 dark:[background:color-mix(in_oklab,rgb(127_29_29)_32%,transparent)] dark:text-red-100'

const ToastViewport = React.forwardRef<
  React.ElementRef<typeof ToastPrimitive.Viewport>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitive.Viewport>
>(({ className, ...props }, ref) => (
  <div className={cn(
    'pointer-events-none fixed bottom-0 right-0 z-[110] flex max-h-dvh w-[390px] max-w-[100vw] flex-col gap-2 p-4',
    // Above the bar of ticked transcripts, which is in the same place on a narrow page.
    'in-[body:has([data-selection-bar])]:bottom-14'
  )}>
    <ToastPrimitive.Viewport
      ref={ref}
      className={cn('m-0 flex list-none flex-col gap-2 outline-none', className)}
      {...props}
    />
    {/* For a Notice. Not in the viewport, which keeps the Tab key among its own toasts. Out of the way
        while a dialog is open: these stay, and on a phone would cover its buttons. */}
    <ul
      data-notices=""
      className="m-0 flex min-h-0 list-none flex-col gap-2 overflow-y-auto empty:hidden in-[body:has([data-slot$=dialog-overlay])]:hidden"
    />
  </div>
))
ToastViewport.displayName = ToastPrimitive.Viewport.displayName

const Toast = React.forwardRef<
  React.ElementRef<typeof ToastPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitive.Root>
>(({ className, ...props }, ref) => (
  <ToastPrimitive.Root
    ref={ref}
    className={cn(
      TOAST_BOX,
      'data-[state=open]:animate-[slideUp_180ms_ease-out] data-[state=closed]:animate-[fadeOut_150ms_ease-in]',
      'data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[swipe=cancel]:translate-x-0 data-[swipe=cancel]:transition-transform data-[swipe=end]:animate-[fadeOut_150ms_ease-in]',
      className
    )}
    {...props}
  />
))
Toast.displayName = ToastPrimitive.Root.displayName

const ToastTitle = React.forwardRef<
  React.ElementRef<typeof ToastPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitive.Title>
>(({ className, ...props }, ref) => (
  <ToastPrimitive.Title
    ref={ref}
    className={cn('font-serif text-base italic text-foreground [overflow-wrap:anywhere]', className)}
    {...props}
  />
))
ToastTitle.displayName = ToastPrimitive.Title.displayName

const ToastDescription = React.forwardRef<
  React.ElementRef<typeof ToastPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitive.Description>
>(({ className, ...props }, ref) => (
  <ToastPrimitive.Description
    ref={ref}
    className={cn('mt-1 text-sm text-muted', className)}
    {...props}
  />
))
ToastDescription.displayName = ToastPrimitive.Description.displayName

const ToastClose = ToastPrimitive.Close
const ToastAction = ToastPrimitive.Action

export {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
}
