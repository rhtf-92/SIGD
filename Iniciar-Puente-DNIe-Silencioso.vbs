Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
repoDir = fso.GetParentFolderName(WScript.ScriptFullName)
cmd = "cmd /c cd /d """ & repoDir & """ && npm --prefix backend run dnie:bridge"
shell.Run cmd, 0, False
