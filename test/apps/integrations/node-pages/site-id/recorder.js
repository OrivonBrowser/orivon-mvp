// A page that answers RECORDER_0_1@siteids.eth: it records what it was handed and answers the label it was given, which holds nothing of the id.
window.orivonIntegration.provide('RECORDER_0_1@siteids.eth', {
  visit: (context, label) => {
    window.noteCall('visit', label, context)
    return { label }
  }
})
