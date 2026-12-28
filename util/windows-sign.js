import { copyFile, readdir } from 'fs/promises'
import path from 'path'

/**
 * electron-builder signing hook for Windows.
 *
 * Signing happens remotely in SignPath, so this hook never signs anything itself. When
 * SIGNED_BINARIES_DIR is set, binaries electron-builder wants signed are replaced by the
 * signed copy of the same name. This is needed because the Squirrel target regenerates the
 * launcher stub every time it packages the application. Without the variable it does nothing.
 */
export default async function(configuration) {
  const signedDirectory = process.env.SIGNED_BINARIES_DIR
  if (!signedDirectory) {
    return
  }

  const fileName = path.basename(configuration.path)
  if ((await readdir(signedDirectory)).includes(fileName)) {
    await copyFile(path.join(signedDirectory, fileName), configuration.path)
    console.log(`Using signed binary for ${fileName}`)
  }
}
