"""Build an isolated ComfyUI super-resolution pass. The original audio is remuxed afterwards."""
def graph(model, file, width, height, source_width, prefix, detail=0.65):
    nodes = {}
    def node(key, kind, **inputs):
        nodes[key] = dict(class_type=kind, inputs=inputs)
        return [key, 0]

    def resize(key, images, method):
        return node(key, "ImageScale", image=images, upscale_method=method, width=width, height=height, crop="disabled")

    def sample(condition, latent, negative):
        return node("sample", "KSampler", model=unet, positive=condition, negative=negative, latent_image=latent,
                    seed=42, steps=1, cfg=1.0, sampler_name="euler", scheduler="simple", denoise=1.0)

    source = node("source", "LoadVideo", file=file)
    if model == "recavsr":
        loader = node("model", "ReCaVSRLoader", transformer="transformer.safetensors")
        video = node("up", "ReCaVSRUpscale", video=source, model=loader, scale=width/source_width,
                     color_fix="wavelet", seed=42, decoder="flashdecoder", kernels="fast", kv_offload=False, encoder="h264")
        options = {"format.codec": "auto"}
    else:
        frames = node("frames", "GetVideoComponents", video=source)
        if model == "relayvsr":
            unet = node("model", "UNETLoader", unet_name="relayvsr_x2_lightx2v_int8_convrot.safetensors", weight_dtype="default")
            vae = node("vae", "VAELoader", vae_name="relayvsr_flash_vae_x2_fp32.safetensors")
            cond = node("cond", "RelayVSRConditioning", model=unet, images=frames)
            latent = sample(cond, ["cond", 1], cond)
            images = node("decode", "VSRDecode", samples=latent, vae=vae, images=frames, detail=detail)
            images = resize("output", images, "area" if 2 * source_width >= width else "lanczos")
        elif model == "seedvr2":
            unet = node("model", "UNETLoader", unet_name="seedvr2_7b_int8_convrot.safetensors", weight_dtype="default")
            vae = node("vae", "VAELoader", vae_name="seedvr2_ema_vae_fp16.safetensors")
            target = resize("target", frames, "lanczos")
            prep = node("prep", "SeedVR2Preprocess", resized_images=target)
            encoded = node("encode", "VAEEncode", pixels=prep, vae=vae)
            chunks = node("chunks", "SeedVR2TemporalChunk", latent=encoded, temporal_overlap=2, chunking_mode="auto")
            cond = node("cond", "SeedVR2Conditioning", model=unet, vae_conditioning=chunks)
            latent = sample(cond, chunks, ["cond", 1])
            merged = node("merge", "SeedVR2TemporalMerge", latents=latent, temporal_overlap=["chunks", 1])
            decoded = node("decode", "VAEDecode", samples=merged, vae=vae)
            images = node("output", "SeedVR2PostProcessing", images=decoded, original_resized_images=target,
                          color_correction_method="wavelet")
        elif model == "flashvsr":
            loader = node("model", "FlashVSRPlusModelLoader", mode="base", precision="bf16", decoder="tiny",
                          attention="auto", auto_download=False, keep_loaded=False, model_directory="")
            images = node("up", "FlashVSRPlusUpscaleFrames", images=frames, model=loader, scale=width/source_width,
                          width=width, height=height, seed=42)
        else:
            raise ValueError("未知超分模型")
        video = node("video", "CreateVideo", images=images, fps=["frames", 2])
        options = {"format.codec": "h264", "format.codec.encoding": "re-encode", "format.codec.encoding.crf": 14.0}
    node("save", "SaveVideo", video=video, filename_prefix=prefix, format="mp4", **options)
    return nodes
