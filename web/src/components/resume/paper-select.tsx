import { useCallback, useState } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { type Paper, PAPERS, isPaper, readPaper, savePaper } from '@/lib/cvs'

const PAPER_ITEMS = (Object.keys(PAPERS) as Paper[]).map((paper) => ({ value: paper, label: PAPERS[paper].label }))

/** The paper the CV is drawn and printed on: a display preference kept in this browser, never a setting. */
export function usePaper(): [Paper, (paper: Paper) => void] {
  const [paper, setPaper] = useState<Paper>(() => readPaper())
  const choose = useCallback((next: Paper) => {
    setPaper(next)
    savePaper(next)
  }, [])
  return [paper, choose]
}

export function PaperSelect({ paper, onChange }: { paper: Paper; onChange: (paper: Paper) => void }) {
  return (
    <Select items={PAPER_ITEMS} value={paper} onValueChange={(next) => { if (isPaper(next)) onChange(next) }}>
      <SelectTrigger size="sm" aria-label="Paper Size" className="w-24">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PAPER_ITEMS.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}
