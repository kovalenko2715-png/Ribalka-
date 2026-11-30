package com.codyx.terminal

import java.io.File
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CodyxTerminalModule : Module() {
  private val workspace: File
    get() = File(appContext.reactContext!!.filesDir, "codyx-workspace").apply { mkdirs() }

  override fun definition() = ModuleDefinition {
    Name("CodyxTerminal")

    AsyncFunction("getWorkspaceDirectory") {
      workspace.canonicalPath
    }

    AsyncFunction("listFiles") {
      val root = workspace.canonicalFile
      val files = mutableListOf<Map<String, String>>()
      fun walk(directory: File) {
        directory.listFiles()?.forEach { file ->
          if (file.name == ".git" || file.name == "node_modules" || file.canonicalPath.startsWith(root.canonicalPath + File.separator).not()) return@forEach
          if (file.isDirectory) walk(file)
          else if (file.isFile) {
            files.add(mapOf("name" to file.name, "path" to file.relativeTo(root).invariantSeparatorsPath, "type" to "file"))
            if (files.size > 5000) throw IllegalStateException("Workspace contains more than 5000 files")
          }
        }
      }
      walk(root)
      files
    }

    AsyncFunction("readFile") { relativePath: String ->
      val file = resolveWorkspaceFile(relativePath)
      if (!file.isFile || file.length() > 2 * 1024 * 1024) {
        throw IllegalArgumentException("File is not a regular file or exceeds 2 MB")
      }
      file.readText(Charsets.UTF_8)
    }

    AsyncFunction("writeFile") { relativePath: String, content: String ->
      val file = resolveWorkspaceFile(relativePath)
      file.parentFile?.mkdirs()
      file.writeText(content, Charsets.UTF_8)
      true
    }

    AsyncFunction("runCommand") { command: String, requestedDirectory: String ->
      if (command.isBlank()) throw IllegalArgumentException("Command cannot be empty")
      val directory = resolveWorkingDirectory(requestedDirectory)
      val process = ProcessBuilder("/system/bin/sh", "-c", command)
        .directory(directory)
        .redirectErrorStream(true)
        .start()
      val output = AtomicReference("")
      val reader = Thread {
        process.inputStream.bufferedReader().use { stream ->
          val result = StringBuilder()
          val buffer = CharArray(4096)
          while (true) {
            val count = stream.read(buffer)
            if (count < 0) break
            if (result.length < 200_000) {
              result.append(buffer, 0, minOf(count, 200_000 - result.length))
            }
          }
          output.set(result.toString())
        }
      }
      reader.start()
      val completed = process.waitFor(45, TimeUnit.SECONDS)
      if (!completed) {
        process.destroyForcibly()
        process.waitFor(2, TimeUnit.SECONDS)
      }
      reader.join(2000)
      mapOf(
        "exitCode" to if (completed) process.exitValue() else 124,
        "output" to output.get(),
        "timedOut" to !completed,
        "workingDirectory" to directory.canonicalPath
      )
    }
  }

  private fun resolveWorkspaceFile(relativePath: String): File {
    val root = workspace.canonicalFile
    val relative = relativePath.replace('\\', '/')
    if (relative.isBlank() || relative.startsWith("/") || relative.split("/").any { it == ".." || it == "." || it == ".git" }) {
      throw IllegalArgumentException("A safe relative file path is required")
    }
    val file = File(root, relative).canonicalFile
    if (!file.path.startsWith(root.path + File.separator)) {
      throw IllegalArgumentException("Path is outside the CodyX workspace")
    }
    return file
  }

  private fun resolveWorkingDirectory(requestedDirectory: String): File {
    val root = workspace.canonicalFile
    val directory = File(requestedDirectory).canonicalFile
    if (directory != root && !directory.path.startsWith(root.path + File.separator)) {
      throw IllegalArgumentException("Terminal is limited to the CodyX workspace")
    }
    if (!directory.isDirectory) throw IllegalArgumentException("Working directory does not exist")
    return directory
  }
}
