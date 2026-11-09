#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ignoredDirectories = new Set(['.git', 'node_modules', '.output', 'dist', 'build'])
const terminalPlanStatuses = ['IMPLEMENTED', 'CLOSED', 'SUPERSEDED', 'REJECTED', 'RESOLVED', 'INVESTIGATION COMPLETED', 'DE-SCOPED']
const terminalEpicStatuses = ['IMPLEMENTED', 'DONE', 'COMPLETED']
const posix = (value) => value.split(path.sep).join('/')

function readStatus(file) {
  const line = fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(0, 40).find((entry) => /^Status:/.test(entry))
  return line ? line.replace(/^Status:\s*/, '').trim() : null
}

function terminalStatus(status, type) {
  const normalized = (status ?? '').replace(/[~*`]/g, '').replace(/^[^A-Za-z0-9]+/, '').toUpperCase()
  const statuses = type === 'epics' ? terminalEpicStatuses : terminalPlanStatuses
  return statuses.some((value) => normalized.startsWith(value))
}

function markdownFiles(directory) {
  if (!fs.existsSync(directory)) return []
  return fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      const file = path.join(directory, entry.name)
      if (entry.isSymbolicLink()) return []
      if (entry.isDirectory()) return ignoredDirectories.has(entry.name) ? [] : markdownFiles(file)
      return entry.isFile() && /\.md$/i.test(entry.name) ? [file] : []
    })
}

function encodeRelative(target) {
  return encodeURI(target.split(path.sep).join('/')).replace(/\(/g, '%28').replace(/\)/g, '%29')
}

function updateDestination(raw, originalLinkFile, linkFile, originalRecord, archivedRecord) {
  const wrapped = raw.startsWith('<') && raw.endsWith('>')
  const value = wrapped ? raw.slice(1, -1) : raw
  if (!value || value.startsWith('#') || value.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(value)) return raw
  const suffixAt = value.search(/[?#]/)
  const target = suffixAt === -1 ? value : value.slice(0, suffixAt)
  const suffix = suffixAt === -1 ? '' : value.slice(suffixAt)
  let decoded
  try {
    decoded = decodeURIComponent(target)
  } catch {
    return raw
  }
  if (path.resolve(path.dirname(originalLinkFile), decoded) !== originalRecord) return raw
  const newPath = path.relative(path.dirname(linkFile), archivedRecord) || path.basename(archivedRecord)
  const updated = `${encodeRelative(newPath)}${suffix}`
  return wrapped ? `<${updated}>` : updated
}

function rewriteLine(line, originalLinkFile, linkFile, originalRecord, archivedRecord) {
  const rewrite = (raw) => updateDestination(raw, originalLinkFile, linkFile, originalRecord, archivedRecord)
  const inline = line.replace(/(\]\(\s*)(<[^>\r\n]*>|(?:\\.|[^)\s])+)/g, (match, prefix, destination) => `${prefix}${rewrite(destination)}`)
  return inline.replace(/(^[ \t]*\[[^\]\r\n]+\]:\s*)(<[^>\r\n]*>|(?:\\.|[^\s\r\n])+)/g,
    (match, prefix, destination) => `${prefix}${rewrite(destination)}`)
}

function rewriteMarkdown(content, originalLinkFile, linkFile, originalRecord, archivedRecord) {
  let fence = null
  return content.split(/(\r?\n)/).map((part, index, parts) => {
    if (index % 2 === 1) return part
    const marker = /^\s*(```+|~~~+)/.exec(part)?.[1]
    if (marker) {
      if (fence === null) fence = marker[0]
      else if (marker[0] === fence) fence = null
      return part
    }
    return fence === null ? rewriteLine(part, originalLinkFile, linkFile, originalRecord, archivedRecord) : part
  }).join('')
}

function archivePaths(root, requested) {
  const file = path.resolve(root, requested)
  const relative = path.relative(root, file)
  if (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error('--file must be inside the project root')
  }
  const normalized = posix(relative)
  if (!/^\.meta\/(plans|epics)\/(?!_archive\/).+\.md$/i.test(normalized)) {
    throw new Error('--file must select a Markdown plan or epic in .meta/plans or .meta/epics')
  }
  let current = root
  for (const component of relative.split(path.sep)) {
    current = path.join(current, component)
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) {
      throw new Error(`Record path must not contain symlinks: ${normalized}`)
    }
  }
  if (!fs.existsSync(file) || !fs.lstatSync(file).isFile()) throw new Error(`Record is not a regular file: ${normalized}`)
  const date = /(\d{4})-(\d{2})-(\d{2})/.exec(path.basename(file))
  const validDate = date && new Date(Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3])))
  if (!date || Number(date[2]) < 1 || Number(date[2]) > 12
    || validDate.getUTCFullYear() !== Number(date[1])
    || validDate.getUTCMonth() !== Number(date[2]) - 1
    || validDate.getUTCDate() !== Number(date[3])) {
    throw new Error(`Record filename must contain a valid YYYY-MM-DD date: ${normalized}`)
  }
  return {
    source: file,
    sourceRelative: normalized,
    type: normalized.split('/')[1],
    destination: path.join(path.dirname(file), '_archive', `${date[1]}-${date[2]}`, path.basename(file)),
  }
}

export function main(argv, log = console.log) {
  let root = process.cwd()
  let requested
  let apply = false
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--file') {
      requested = argv[index + 1]
      index += 1
    } else if (argv[index] === '--root') {
      root = path.resolve(argv[index + 1] ?? '')
      index += 1
    } else if (argv[index] === '--apply') apply = true
    else throw new Error(`Unknown argument: ${argv[index]}`)
  }
  if (!requested) throw new Error('--file requires a project-relative record path')

  const paths = archivePaths(root, requested)
  const status = readStatus(paths.source)
  if (!terminalStatus(status, paths.type)) throw new Error(`Record must have a completed terminal Status before archiving: ${status ?? 'no Status header'}`)
  let destinationParent = root
  for (const component of path.relative(root, path.dirname(paths.destination)).split(path.sep)) {
    destinationParent = path.join(destinationParent, component)
    if (fs.existsSync(destinationParent) && fs.lstatSync(destinationParent).isSymbolicLink()) {
      throw new Error(`Archive path must not contain symlinks: ${posix(path.relative(root, destinationParent))}`)
    }
  }
  if (fs.existsSync(paths.destination)) throw new Error(`Archive destination already exists: ${posix(path.relative(root, paths.destination))}`)

  const files = markdownFiles(root)
  const rewrites = []
  for (const file of files) {
    const original = fs.readFileSync(file, 'utf8')
    const linkContext = file === paths.source ? paths.destination : file
    const updated = rewriteMarkdown(original, file, linkContext, paths.source, paths.destination)
    if (updated !== original) rewrites.push({ file, content: updated })
  }

  log(`${apply ? 'archive' : 'preview'} ${paths.sourceRelative} -> ${posix(path.relative(root, paths.destination))}`)
  log(`Links to update: ${rewrites.length} Markdown file(s)`)
  if (!apply) {
    log('Dry run: no files changed. Re-run with --apply after reviewing the move.')
    return { moved: false, rewrittenFiles: 0 }
  }

  fs.mkdirSync(path.dirname(paths.destination), { recursive: true })
  fs.renameSync(paths.source, paths.destination)
  for (const rewrite of rewrites) {
    const destination = rewrite.file === paths.source ? paths.destination : rewrite.file
    fs.writeFileSync(destination, rewrite.content)
  }
  log(`Moved record and rewrote links in ${rewrites.length} Markdown file(s).`)
  return { moved: true, rewrittenFiles: rewrites.length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
