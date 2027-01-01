/** It worked: a green circle that pops in, and a tick that draws itself. Only a picture, so say it in words too. */
export function DoneTick() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" data-testid="done-tick" className="h-15 w-15">
      <circle cx="24" cy="24" r="22" className="origin-center animate-[tickPop_320ms_cubic-bezier(0.2,1.5,0.5,1)] fill-emerald-700" />
      <path
        d="M14.5 24.5l6.5 6.5 13-14"
        className="animate-[tickDraw_280ms_ease-out_220ms_backwards] fill-none stroke-solid-foreground stroke-[4] [stroke-dasharray:32] [stroke-linecap:round] [stroke-linejoin:round]"
      />
    </svg>
  )
}
