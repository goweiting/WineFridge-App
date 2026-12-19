' Starts the Wine Fridge daemon with no visible window.
Dim fso, here
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run """" & here & "\winefridge-daemon.cmd""", 0, False
