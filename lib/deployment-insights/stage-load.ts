// Open Backup UI v1.5.0
import type { ActualRun, BottleneckStage } from './model'

export const loadStages = ['Source', 'Proxy', 'Network', 'Target'] as const
export type StageLoad = Partial<Record<BottleneckStage, number>>

// Some workload types omit stages from their Busy/Load log line. Preserve
// measured zeros and leave out any stage for which VBR supplies no reading.
export function parseStageLoad(line: string): StageLoad | null {
  const summary = /^\s*(?:busy|load)\s*:\s*(.+?)\s*$/i.exec(line)
  if (!summary) return null
  const values: StageLoad = {}
  for (const part of summary[1].split('>')) {
    const field = /^\s*(source|proxy|network|target)\s+(\d+(?:\.\d+)?)%\s*$/i.exec(part)
    if (!field) return null
    const stage = loadStages.find(key => key.toLowerCase() === field[1].toLowerCase())!
    const value = Number(field[2])
    if (value > 100 || values[stage] !== undefined) return null
    values[stage] = value
  }
  return values
}

export function sessionStageLoad(tasks: readonly { busy: StageLoad | null }[]): StageLoad | undefined {
  if (!tasks.length) return undefined
  const load: StageLoad = {}
  for (const stage of loadStages) {
    let sum = 0, count = 0
    for (const task of tasks) {
      const value = task.busy?.[stage]
      if (value !== undefined) { sum += value; count++ }
    }
    if (count) load[stage] = sum / count
  }
  return Object.keys(load).length ? load : undefined
}

export function compareStageLoad(runs: readonly ActualRun[]) {
  const measured = runs.filter(run => run.stageLoad && Object.keys(run.stageLoad).length)
  const classified = runs.filter(run => run.stage)
  const stages = loadStages.map(stage => {
    const values = measured.flatMap(run => {
      const value = run.stageLoad?.[stage]
      return value === undefined ? [] : [value]
    })
    const primary = classified.filter(run => run.stage === stage).length
    return {
      stage, measured: values.length, primary,
      mean: values.length ? values.reduce((a,b) => a+b, 0) / values.length : null,
      share: classified.length ? 100 * primary / classified.length : null,
    }
  }).filter(row => row.measured || row.primary)
  return { stages, measured, classified: classified.length }
}
