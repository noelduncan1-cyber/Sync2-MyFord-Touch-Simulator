// Voice (VUI) plugin surface, split out of Bootstrap (32K class limit).
// ACVoice in AppConsole.swf calls these on Plugins.Player /
// AppConsolePlugin during a voice session; forward to the JS host,
// which owns ASR/TTS/prompt audio. The screens themselves are the real
// VoiceConsoleObject.swf / VUI.swf / WCISHalf.swf.
class VoiceShim {
    static function installPlayer(p) {
        p.setVRActive = function(v) { Bootstrap.host("vrActive", v ? "1" : "0"); };
        p.setScrollBarVisibility = function(v) {};
    }
    // Host-requested state change. Voice-driven changes must carry
    // {fromVR:true}: AppConsole.ActivateApp otherwise hides the VUI
    // popup + VoiceConsoleObject on every primary-screen change.
    static function forceState(state, flag) {
        var mc = Bootstrap.appClip;
        if (mc && mc.viewClass)
            mc.viewClass.RequestStateChange(mc, state, flag == "fromVR" ? { fromVR: true } : null);
        else Bootstrap.log("forceState: AppConsole not ready");
    }
    static function installAppConsole(acp) {
        // On-screen Cancel Voice in VUI.swf -> ACVoice.HideVUIPopup(true)
        // -> AppConsole.CancelVoiceSession() -> here.
        acp.VR_CancelSession = function() { Bootstrap.host("vrCancel"); };
        acp.VR_GUISelectionMade = function(id) { Bootstrap.host("vrUtterance", String(id)); };
    }
}
