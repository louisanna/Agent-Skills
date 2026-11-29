/**
 * 工具链识别：按目录特征判断种类并抽取版本，不执行任何二进制。
 *
 * 识别顺序按特征强度排列；认不出的一律不登记，避免把项目目录当成工具链。
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'

async function isDir(path) {
  try { return (await stat(path)).isDirectory() } catch { return false }
}

async function isFile(path) {
  try { return (await stat(path)).isFile() } catch { return false }
}

async function readText(path, limit = 8192) {
  try { return (await readFile(path, 'utf8')).slice(0, limit) } catch { return undefined }
}

async function subdirs(path) {
  try {
    return (await readdir(path, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name)
  } catch { return [] }
}

/** 从 `Key = Value` 形式的 properties 文本里取一个键。 */
function property(text, key) {
  if (text === undefined) return undefined
  const match = new RegExp(`^${key}\\s*=\\s*(.+)$`, 'm').exec(text)
  return match === null ? undefined : match[1].trim()
}

/** 从 `KEY="value"` 形式的 release 文件里取一个键。 */
function quoted(text, key) {
  if (text === undefined) return undefined
  const match = new RegExp(`^${key}="?([^"\\n]+)"?$`, 'm').exec(text)
  return match === null ? undefined : match[1].trim()
}

/** 名称与版本分开登记：id 形如 `android-ndk@30.0.16248370`，无版本时就是名称。 */
function descriptor(name, kind, label, root, version, env, pathPrepend) {
  const trimmed = String(version ?? '').trim()
  const id = trimmed === '' ? name : `${name}@${trimmed}`
  return { id, name, kind, label, root, version: trimmed, env, pathPrepend }
}

/** android-ndk：source.properties + toolchains/。 */
async function detectNdk(dir) {
  if (!await isFile(join(dir, 'source.properties'))) return undefined
  const text = await readText(join(dir, 'source.properties'))
  if (text === undefined || !/Android NDK/i.test(text)) return undefined
  if (!await isDir(join(dir, 'toolchains'))) return undefined
  const revision = property(text, 'Pkg.Revision') ?? ''
  const release = property(text, 'Pkg.ReleaseName') ?? ''
  const label = release === '' ? 'Android NDK' : `Android NDK ${release}`
  return descriptor('android-ndk', 'ndk', `${label} (${revision})`, dir, revision, {
    ANDROID_NDK_HOME: dir,
    ANDROID_NDK_ROOT: dir,
  }, [dir])
}

/** android-sdk：platform-tools + (cmdline-tools | platforms)。 */
async function detectSdk(dir) {
  if (!await isDir(join(dir, 'platform-tools'))) return undefined
  if (!await isDir(join(dir, 'platforms')) && !await isDir(join(dir, 'cmdline-tools'))) return undefined
  const buildTools = (await subdirs(join(dir, 'build-tools'))).sort()
  const platforms = (await subdirs(join(dir, 'platforms'))).sort()
  const version = buildTools.length > 0 ? buildTools[buildTools.length - 1] : (platforms[platforms.length - 1] ?? '')
  const label = `Android SDK（build-tools ${buildTools.join('/') || '无'}）`
  return descriptor('android-sdk', 'sdk', label, dir, version, {
    ANDROID_HOME: dir,
    ANDROID_SDK_ROOT: dir,
  }, [join(dir, 'platform-tools'), join(dir, 'cmdline-tools', 'latest', 'bin'), join(dir, 'emulator')])
}

/** android-studio：product-info.json + bin/。 */
async function detectStudio(dir) {
  // product-info.json 通常几十 KB，不能走 readText 的截断读取，否则 JSON 解析必坏。
  let raw
  try { raw = await readFile(join(dir, 'product-info.json'), 'utf8') } catch { return undefined }
  let info
  try { info = JSON.parse(raw) } catch { return undefined }
  if (String(info?.name ?? '') !== 'Android Studio') return undefined
  const version = String(info?.buildNumber ?? info?.version ?? '')
  return descriptor('android-studio', 'studio', `Android Studio ${version}`, dir, version, {}, [])
}

/** jdk：release + bin/java.exe。 */
async function detectJdk(dir) {
  if (!await isFile(join(dir, 'release'))) return undefined
  if (!await isFile(join(dir, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'))) return undefined
  const text = await readText(join(dir, 'release'))
  const version = quoted(text, 'JAVA_VERSION') ?? ''
  return descriptor('jdk', 'jdk', `JDK ${version}`, dir, version, { JAVA_HOME: dir }, [join(dir, 'bin')])
}

/** cmake：bin/cmake.exe + share/cmake-<版本>。 */
async function detectCmake(dir) {
  if (!await isFile(join(dir, 'bin', process.platform === 'win32' ? 'cmake.exe' : 'cmake'))) return undefined
  const shares = (await subdirs(join(dir, 'share'))).filter(name => /^cmake-\d/.test(name)).sort()
  const version = shares.length > 0 ? shares[shares.length - 1].replace(/^cmake-/, '') : ''
  return descriptor('cmake', 'cmake', `CMake ${version}`, dir, version, {}, [join(dir, 'bin')])
}

/** ninja：ninja.exe 或 bin/ninja。 */
async function detectNinja(dir) {
  const exe = process.platform === 'win32' ? 'ninja.exe' : 'ninja'
  if (!await isFile(join(dir, exe)) && !await isFile(join(dir, 'bin', exe))) return undefined
  return descriptor('ninja', 'ninja', 'Ninja', dir, '', {}, [await isFile(join(dir, exe)) ? dir : join(dir, 'bin')])
}

/** gradle：容器目录里含 gradle-<版本>/bin/gradle。 */
async function detectGradle(dir) {
  const candidates = []
  if (await isFile(join(dir, 'bin', process.platform === 'win32' ? 'gradle.bat' : 'gradle'))) candidates.push(dir)
  for (const name of await subdirs(dir)) {
    if (!/^gradle-\d/.test(name)) continue
    if (await isFile(join(dir, name, 'bin', process.platform === 'win32' ? 'gradle.bat' : 'gradle'))) {
      candidates.push(join(dir, name))
    }
  }
  if (candidates.length === 0) return undefined
  const root = candidates[0]
  const version = /^gradle-(.+)$/.exec(basename(root))?.[1] ?? ''
  return descriptor('gradle', 'gradle', `Gradle ${version}`, root, version, { GRADLE_HOME: root }, [join(root, 'bin')])
}

/** python：python.exe 或 bin/python3。 */
async function detectPython(dir) {
  const candidates = [
    join(dir, 'python.exe'),
    join(dir, 'bin', 'python3'),
    join(dir, 'bin', 'python'),
  ]
  for (const exe of candidates) {
    if (!await isFile(exe)) continue
    return descriptor('python', 'python', 'Python', dir, '', { PYTHON_HOME: dir }, [dir, join(dir, 'Scripts'), join(dir, 'bin')])
  }
  return undefined
}

/** 识别一个目录属于哪种工具链；认不出返回 undefined。 */
export async function detectToolchain(dir) {
  for (const detect of [detectNdk, detectSdk, detectStudio, detectJdk, detectCmake, detectGradle, detectNinja, detectPython]) {
    const found = await detect(dir)
    if (found !== undefined) return found
  }
  return undefined
}

/** 扫描若干根目录的一层子目录；gradle 这类嵌套形态由 detect 自己下钻一层。 */
export async function scanRoots(roots) {
  const found = []
  const skipped = []
  for (const root of roots) {
    if (!await isDir(root)) { skipped.push(root); continue }
    for (const name of await subdirs(root)) {
      const candidate = join(root, name)
      const detected = await detectToolchain(candidate)
      if (detected !== undefined) found.push(detected)
    }
  }
  return { found, skipped }
}
