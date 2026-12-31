import { useLayoutEffect, type RefObject } from 'react'

// Observe whole content blocks, never individual heatmap points or video frames.
// Elements remain visible if observers or animations aren't supported.
export function usePageMotion(root: RefObject<HTMLElement | null>, view: string) {
  useLayoutEffect(() => {
    const page = root.current
    if (
      !page ||
      !view ||
      !window.IntersectionObserver ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return

    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting) continue
          observer.unobserve(target)
          target.setAttribute('data-entered', 'true')
        }
      },
      { rootMargin: '0px 0px -32px 0px' },
    )

    const blocks = page.querySelectorAll(
      page.classList.contains('startPage')
        ? '.footageIntro,.footage figure,.entry > h2,.sessionSetup'
        : ':scope > header,:scope > section,:scope > .pair:not(.replays) > section,:scope > .halves > section,.sessionDetails .pair > section,.practicePlan,.recordLine,.skillList,.skillDetail',
    )
    for (const el of blocks) {
      el.setAttribute('data-entered', 'false')
      observer.observe(el)
    }
    return () => {
      observer.disconnect()
      for (const el of blocks) el.removeAttribute('data-entered')
    }
  }, [root, view])
}
