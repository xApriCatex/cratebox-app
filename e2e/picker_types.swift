// What iOS itself makes of the types the Files window is asked for, and which songs can then be chosen in it.
// run.sh builds this for the simulator and runs it on the simulated iPhone: one argument per list, the types with commas.
import Foundation
import UniformTypeIdentifiers

// As expo-file-system turns them into Apple's types (ios/FilePickingUtils.swift: toUTType, createFilePicker).
func asked(_ names: [String]) -> [UTType] {
  var types: [UTType] = []
  for name in names {
    if name == "*/*" {
      types.append(UTType.item)
    } else if name == "audio/*" {
      types.append(UTType.audio)
    } else if let type = UTType(mimeType: name) {
      types.append(type)
    }
  }
  return types.isEmpty ? [UTType.item] : types
}

for list in CommandLine.arguments.dropFirst() {
  let types = asked(list.split(separator: ",").map { String($0) })
  var songs: [String] = []
  for ext in ["mp3", "m4a", "wav", "flac", "aiff", "mp4", "wma", "ogg"] {
    var free = false
    if let song = UTType(filenameExtension: ext) {
      for type in types where song.conforms(to: type) { free = true }
    }
    songs.append(ext + (free ? " yes" : " GREY"))
  }
  let names = types.map { $0.identifier }.joined(separator: " ")
  print("PROBE, Files asked for \(list): to iOS that is \(names). Can be chosen: \(songs.joined(separator: ", "))")
}
