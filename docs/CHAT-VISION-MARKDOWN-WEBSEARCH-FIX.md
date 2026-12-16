# Chat, vision, Markdown and factual-search integration notes

## Implemented changes

- Routes conversations containing image attachments to the configured vision model rather than assuming a text-only model.
- Keeps the existing provider environment-variable names.
- Uses Groq Responses API image input parts for vision requests.
- Limits chat attachments to the provider's supported image count.
- Uses Groq built-in browser search for supported factual-search requests.
- Renders chat output with react-markdown and remark-gfm; raw HTML is not enabled.
- Keeps video and 3D out of the active Creative Studio navigation.
- Shows configuration-derived provider states without treating configuration as proof of live provider health.
- Adds transcript analysis in Chat. This sends transcript text to the chat model; it is not native audio Q&A or acoustic speaker identification.

## Product boundaries

The audio transcript workflow analyzes recognized text. It does not send the original waveform for acoustic reasoning. Advanced diarization and full-duplex real-time voice are not represented as completed capabilities.

Video and 3D generation remain outside the active product scope. Sentinel policy authoring/evaluation and external dispatch should only be described as available when their complete implementation is enabled.
