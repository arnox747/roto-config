// Device LED/text color palette — extracted verbatim from the shipped
// build (83 entries). Index values stored on the device refer into
// COLOR_SCHEMES; out-of-range values resolve to index 0, as the
// shipped app does.
const COLOR_SCHEMES = [{"bgColor":"#FF94A6","fgColor":"#000"},{"bgColor":"#FFA529","fgColor":"#000"},{"bgColor":"#CC9927","fgColor":"#000"},{"bgColor":"#F7F47C","fgColor":"#000"},{"bgColor":"#BFFB00","fgColor":"#000"},{"bgColor":"#1AFF2F","fgColor":"#000"},{"bgColor":"#25FFA8","fgColor":"#000"},{"bgColor":"#5CFFE8","fgColor":"#000"},{"bgColor":"#8BC5FF","fgColor":"#000"},{"bgColor":"#5480E4","fgColor":"#000"},{"bgColor":"#92A7FF","fgColor":"#000"},{"bgColor":"#D86CE4","fgColor":"#000"},{"bgColor":"#E553A0","fgColor":"#000"},{"bgColor":"#FFFFFF","fgColor":"#000"},{"bgColor":"#FF3636","fgColor":"#000"},{"bgColor":"#F66C03","fgColor":"#000"},{"bgColor":"#99624B","fgColor":"#000"},{"bgColor":"#FFF034","fgColor":"#000"},{"bgColor":"#87FF67","fgColor":"#000"},{"bgColor":"#3DC300","fgColor":"#000"},{"bgColor":"#00BFAF","fgColor":"#000"},{"bgColor":"#19E9FF","fgColor":"#000"},{"bgColor":"#10A4EE","fgColor":"#000"},{"bgColor":"#007DC0","fgColor":"#000"},{"bgColor":"#886CE4","fgColor":"#000"},{"bgColor":"#B677C6","fgColor":"#000"},{"bgColor":"#FF39D4","fgColor":"#000"},{"bgColor":"#D0D0D0","fgColor":"#000"},{"bgColor":"#E4685A","fgColor":"#000"},{"bgColor":"#FFA374","fgColor":"#000"},{"bgColor":"#D3AD71","fgColor":"#000"},{"bgColor":"#EDFFAE","fgColor":"#000"},{"bgColor":"#D2E498","fgColor":"#000"},{"bgColor":"#BAD074","fgColor":"#000"},{"bgColor":"#9BC48D","fgColor":"#000"},{"bgColor":"#D4FDE1","fgColor":"#000"},{"bgColor":"#CDF1F8","fgColor":"#000"},{"bgColor":"#B9C1E3","fgColor":"#000"},{"bgColor":"#CDBBE4","fgColor":"#000"},{"bgColor":"#AE98E5","fgColor":"#000"},{"bgColor":"#E5DCE1","fgColor":"#000"},{"bgColor":"#A9A9A9","fgColor":"#000"},{"bgColor":"#E6928B","fgColor":"#000"},{"bgColor":"#B78256","fgColor":"#000"},{"bgColor":"#99836A","fgColor":"#000"},{"bgColor":"#BFBA69","fgColor":"#000"},{"bgColor":"#A6BE00","fgColor":"#000"},{"bgColor":"#7DB04D","fgColor":"#000"},{"bgColor":"#88C2BA","fgColor":"#000"},{"bgColor":"#9BB3C4","fgColor":"#000"},{"bgColor":"#85A5C7","fgColor":"#000"},{"bgColor":"#8393CC","fgColor":"#000"},{"bgColor":"#A595B5","fgColor":"#000"},{"bgColor":"#BF9FBE","fgColor":"#000"},{"bgColor":"#BC7196","fgColor":"#000"},{"bgColor":"#7B7B7B","fgColor":"#000"},{"bgColor":"#AF3333","fgColor":"#FFF"},{"bgColor":"#A95131","fgColor":"#FFF"},{"bgColor":"#724F41","fgColor":"#FFF"},{"bgColor":"#DBC300","fgColor":"#FFF"},{"bgColor":"#85961F","fgColor":"#FFF"},{"bgColor":"#539F31","fgColor":"#FFF"},{"bgColor":"#0A9C8E","fgColor":"#FFF"},{"bgColor":"#236384","fgColor":"#FFF"},{"bgColor":"#1A2F96","fgColor":"#FFF"},{"bgColor":"#2F52A2","fgColor":"#FFF"},{"bgColor":"#624BAD","fgColor":"#FFF"},{"bgColor":"#A34BAD","fgColor":"#FFF"},{"bgColor":"#CC2E6E","fgColor":"#FFF"},{"bgColor":"#3C3C3C","fgColor":"#FFF"},{"bgColor":"#000000","fgColor":"#FFF"},{"bgColor":"#FF0000","fgColor":"#FFF"},{"bgColor":"#00FF00","fgColor":"#000"},{"bgColor":"#FFFF00","fgColor":"#000"},{"bgColor":"#0000FF","fgColor":"#FFF"},{"bgColor":"#FF00FF","fgColor":"#FFF"},{"bgColor":"#00FFFF","fgColor":"#000"},{"bgColor":"#800000","fgColor":"#FFF"},{"bgColor":"#808000","fgColor":"#000"},{"bgColor":"#008000","fgColor":"#FFF"},{"bgColor":"#008080","fgColor":"#000"},{"bgColor":"#000080","fgColor":"#FFF"},{"bgColor":"#800080","fgColor":"#FFF"}];
function getColorScheme(i) {
    if (typeof i !== "number" || Number.isNaN(i) || i < 0 || i >= COLOR_SCHEMES.length) i = 0;
    return COLOR_SCHEMES[i | 0];
}
const SCHEME = {
    midi:  { bgColor: "#FFA529", fgColor: "#000" },
    plugin:{ bgColor: "#87CEFA", fgColor: "#000" },
    mix:   { bgColor: "#7CFC00", fgColor: "#000" },
    black: { bgColor: "#000",    fgColor: "#FFF" },
    grey:  { bgColor: "#7F7F7F", fgColor: "#FFF" },
    white: { bgColor: "#FFF",    fgColor: "#000" },
    midiColorSchemeIndex: 1,
    pluginParamColourSchemeIndex: 64,
    pluginMacroParamColourSchemeIndex: 21,
    midiCcDefaultColourSchemeIndex: 70,
    midiPgmChangeDefaultColourSchemeIndex: 79,
    midiNoteDefaultColourSchemeIndex: 82,
};
