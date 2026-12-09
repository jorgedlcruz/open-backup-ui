'use client'
// Open Backup UI v1.5.0

import Link from 'next/link'
import { MessageSquare } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { v4 } from 'uuid'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { FEEDBACK_LIMIT, feedbackPermitted, sendFeedback } from '@/lib/telemetry/feedback'
import { TELEMETRY_STATUS_EVENT } from '@/lib/telemetry/runtime'

export function FeedbackDialog({ className }: { className: string }) {
  const { t, formatNumber } = useI18n()
  const inputId = useId()
  const [open, setOpen] = useState(false)
  const [permitted, setPermitted] = useState(false)
  const [message, setMessage] = useState('')
  const [state, setState] = useState<'ready' | 'sending' | 'unconfirmed' | 'sent'>('ready')
  const submitting = useRef(false)
  const lastSubmission = useRef<{ text: string; id: string } | null>(null)

  useEffect(() => {
    if (!open) return
    function refresh() { setPermitted(feedbackPermitted()) }
    refresh()
    window.addEventListener(TELEMETRY_STATUS_EVENT, refresh)
    return () => window.removeEventListener(TELEMETRY_STATUS_EVENT, refresh)
  }, [open])

  function toggle(next: boolean) {
    if (next) setPermitted(feedbackPermitted())
    else if (state === 'sent') setState('ready')
    setOpen(next)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = message.trim()
    if (submitting.current || !text) return
    submitting.current = true
    setState('sending')
    try {
      if (lastSubmission.current?.text !== text) lastSubmission.current = { text, id: v4() }
      const result = await sendFeedback(text, lastSubmission.current.id)
      if (result === 'sent') {
        lastSubmission.current = null
        setMessage('')
        setState('sent')
      } else if (result === 'disabled') {
        setPermitted(false)
        setState('ready')
      } else {
        setState('unconfirmed')
      }
    } catch {
      setState('unconfirmed')
    } finally {
      submitting.current = false
    }
  }

  return <Dialog open={open} onOpenChange={toggle}>
    <DialogTrigger asChild>
      <button type="button" className={`${className} ph-no-capture`}>
        <MessageSquare aria-hidden="true" size={14} />{t('Feedback')}
      </button>
    </DialogTrigger>
    <DialogContent className="ph-no-capture sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{t('Send feedback')}</DialogTitle>
        <DialogDescription role={state === 'sent' ? 'status' : undefined}>{state === 'sent'
          ? t('Thank you! Your feedback was sent.')
          : t('Your message goes to the Open Backup UI team via PostHog. Leave out credentials and customer data.')}</DialogDescription>
      </DialogHeader>
      {state === 'sent' ? <DialogFooter><DialogClose asChild><Button autoFocus>{t('Done')}</Button></DialogClose></DialogFooter>
        : <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <label className="text-sm font-medium" htmlFor={inputId}>{t('Your feedback')}</label>
            <Textarea id={inputId} rows={4} maxLength={FEEDBACK_LIMIT} value={message} required
              disabled={state === 'sending'} onChange={event => { setMessage(event.target.value); setState('ready') }} />
            <span className="text-end text-xs tabular-nums text-muted-foreground">{formatNumber(message.length)} / {formatNumber(FEEDBACK_LIMIT)}</span>
          </div>
          {!permitted && <p role="status" className="text-sm text-muted-foreground">
            {t('Feedback requires usage sharing in this browser.')} <Link href="/settings/telemetry" className="text-primary underline" onClick={() => setOpen(false)}>{t('Telemetry')}</Link>
          </p>}
          {state === 'unconfirmed' && <p role="alert" className="text-sm text-destructive">
            {t('Delivery could not be confirmed. Your message is here if you want to retry.')}
          </p>}
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline">{t('Close')}</Button></DialogClose>
            <Button type="submit" disabled={!permitted || !message.trim() || state === 'sending'}>
              {state === 'sending' ? t('Sending…') : t('Send feedback')}
            </Button>
          </DialogFooter>
        </form>}
    </DialogContent>
  </Dialog>
}
