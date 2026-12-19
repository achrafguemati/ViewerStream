/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2026 Vendicated and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { definePluginSettings, SettingsStore } from "@api/Settings";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { debounce } from "@shared/debounce";
import { Logger } from "@utils/Logger";
import definePlugin, { makeRange, OptionType, PluginSettingComponentProps } from "@utils/types";
import { findStoreLazy } from "@webpack";
import {
    ChannelRTCStore,
    Checkbox,
    FluxDispatcher,
    MediaEngineStore,
    Menu,
    SelectedChannelStore,
    showToast,
} from "@webpack/common";

const logger = new Logger("ViewerStream");

type Quality = "auto" | "source" | "1440p" | "1080p" | "720p" | "480p" | "360p";
type RealQuality = Exclude<Quality, "auto">;

const QUALITY_ORDER: Quality[] = [
    "auto",
    "source",
    "1440p",
    "1080p",
    "720p",
    "480p",
    "360p",
];

const QUALITY_OPTIONS: Array<{ label: string; value: Quality; }> = [
    { label: "Auto (let Discord decide)", value: "auto" },
    { label: "Source (original)", value: "source" },
    { label: "1440p", value: "1440p" },
    { label: "1080p", value: "1080p" },
    { label: "720p", value: "720p" },
    { label: "480p", value: "480p" },
    { label: "360p (data saver)", value: "360p" },
];

const DEFAULT_QUALITIES: Quality[] = ["1080p", "720p", "480p"];

const QUALITY_SIZES: Record<RealQuality, { width: number; height: number; }> = {
    source: { width: 3840, height: 2160 },
    "1440p": { width: 2560, height: 1440 },
    "1080p": { width: 1920, height: 1080 },
    "720p": { width: 1280, height: 720 },
    "480p": { width: 854, height: 480 },
    "360p": { width: 640, height: 360 },
};

interface Size {
    width: number;
    height: number;
}

interface QualityRung extends Size {
    quality: RealQuality;
}

interface VideoSizeEvent {
    type: "VIDEO_SIZE_UPDATE";
    streamId: string;
    dimensions: Size;
    zoom?: number;
    /** Marks events this plugin dispatched, so they are not processed again. */
    __viewerStreamForced?: boolean;
}

interface PerformanceStats {
    packetLossRate?: number;
    frameRate?: number;
    /** Discord reports the received video height here, not the full resolution. */
    resolution?: number;
    numDatapoints?: number;
}

interface MediaEngineStatsStoreLike {
    getAccumulatedPerformanceStats(
        mediaEngineConnectionId: string,
        userId: string,
        window: "short" | "long"
    ): PerformanceStats | null;
}

/** The browser media engine plays stream audio through a plain <audio> element. */
interface StreamAudioOutput {
    id?: string;
    audioElement?: HTMLAudioElement;
    audioContext?: AudioContext;
    stream?: MediaStream;
    sinkId?: string | null;
    _mute?: boolean;
    _volume?: number;
    updateAudioElement?: (this: StreamAudioOutput) => void;
}

interface StreamGainGraph {
    context: AudioContext;
    source: MediaStreamAudioSourceNode;
    gain: GainNode;
    output: StreamAudioOutput;
    ownerId: string;
    track: MediaStreamTrack;
    originalUpdate: (this: StreamAudioOutput) => void;
    originalSinkId?: string;
    sinkId?: string | null;
}

/** Quality currently used for each stream owner, as an index into that stream's ladder. */
const qualityIndex = new Map<string, number>();
/** When the last automatic quality change happened, for cooldowns. */
const lastQualityChange = new Map<string, number>();
/** When the connection started looking stable, for stepping back up. */
const goodSince = new Map<string, number>();
/** The last real size Discord reported for a stream, used to restore Auto. */
const lastRealSize = new Map<string, Size & { zoom?: number; }>();
/** Volume already sent for each stream owner, so we do not spam the dispatcher. */
const appliedVolume = new Map<string, number>();
/** The stream connection the volume was last sent to, so it is reapplied when Discord recreates it. */
const appliedConnection = new Map<string, object | null>();
/** Last time volume was applied, so video size events cannot spam the dispatcher. */
const lastVolumeAttempt = new Map<string, number>();
/** Web Audio graphs used to boost stream audio past the browser's 100% limit. */
const streamGains = new Map<StreamAudioOutput, StreamGainGraph>();
/** Stream connections whose ducking we disabled, so it can be restored. */
const duckingFixed = new WeakSet<object>();
/** Stream owners whose synced volume was reset to remove old >100% boost values. */
const syncedVolumeRepaired = new Set<string>();

let qualityTimer: ReturnType<typeof setInterval> | null = null;
let statsStore: MediaEngineStatsStoreLike | null | undefined;

function isQuality(value: unknown): value is Quality {
    return typeof value === "string" && QUALITY_ORDER.includes(value as Quality);
}

function normalizeQualities(qualities: Quality[]): Quality[] {
    const unique = [...new Set(qualities.filter(isQuality))];
    if (unique.includes("auto")) return ["auto"];
    if (unique.length === 0) return ["auto"];

    return QUALITY_ORDER.filter(quality => quality !== "auto" && unique.includes(quality));
}

function getAllowedQualities(): Quality[] {
    const stored = settings.store.allowedQualities;
    return normalizeQualities(Array.isArray(stored) ? stored : DEFAULT_QUALITIES);
}

function hasAutoQuality() {
    return getAllowedQualities().includes("auto");
}

function toggleQuality(selected: Quality[], quality: Quality): Quality[] {
    if (quality === "auto") {
        return selected.includes("auto") ? [...DEFAULT_QUALITIES] : ["auto"];
    }

    const withoutAuto = selected.filter(item => item !== "auto");
    const next = withoutAuto.includes(quality)
        ? withoutAuto.filter(item => item !== quality)
        : [...withoutAuto, quality];

    return normalizeQualities(next.length ? next : ["auto"]);
}

function describeQualities(qualities: Quality[]) {
    if (qualities.includes("auto")) return "Auto (Discord decides)";
    return qualities
        .map(quality => QUALITY_OPTIONS.find(option => option.value === quality)?.label ?? quality)
        .join(" + ");
}

function QualitiesSetting({ setValue }: PluginSettingComponentProps) {
    const { allowedQualities } = settings.use(["allowedQualities"]);
    const selected = normalizeQualities(Array.isArray(allowedQualities) ? allowedQualities : DEFAULT_QUALITIES);

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <Heading tag="h5">Allowed stream qualities</Heading>
            <Paragraph>
                Pick every quality you are happy to watch. The best one is used first, and if your
                connection struggles it drops to the next one instead of stopping. Keep at least one.
            </Paragraph>

            {QUALITY_OPTIONS.map(option => (
                <Checkbox
                    key={option.value}
                    value={selected.includes(option.value)}
                    onChange={() => setValue(toggleQuality(selected, option.value))}
                    size={20}
                >
                    {option.label}
                </Checkbox>
            ))}
        </div>
    );
}

const settings = definePluginSettings({
    allowedQualities: {
        type: OptionType.COMPONENT,
        component: QualitiesSetting,
        default: DEFAULT_QUALITIES,
    },
    streamVolume: {
        type: OptionType.SLIDER,
        description: "Stream audio volume. Discord's default is 18%; 100% is normal, above 100% boosts it (loud audio may distort).",
        markers: makeRange(100, 500, 50),
        default: 100,
        stickToMarkers: true,
    },
    preventDucking: {
        type: OptionType.BOOLEAN,
        description: "Stop Discord from lowering stream audio when other people speak.",
        default: true,
    },
});

function getTargetSize(quality: RealQuality, maxResolution?: Partial<Size>): Size {
    if (quality === "source" && maxResolution?.width && maxResolution.height) {
        return { width: maxResolution.width, height: maxResolution.height };
    }

    return QUALITY_SIZES[quality];
}

function getStreamParticipants() {
    const channelId = SelectedChannelStore.getVoiceChannelId();
    if (!channelId) return [];

    try {
        return ChannelRTCStore.getStreamParticipants(channelId);
    } catch (error) {
        logger.error("Failed to read stream participants", error);
        return [];
    }
}

function findParticipantByOwner(ownerId: string) {
    return getStreamParticipants().find(participant => participant.stream.ownerId === ownerId) ?? null;
}

function findParticipantByStreamId(streamId: string) {
    return getStreamParticipants().find(
        participant => participant.streamId === streamId || participant.id === streamId
    ) ?? null;
}

/**
 * Builds the fallback ladder for one stream. Source resolves to the streamer's
 * real source size, and qualities the streamer cannot send are removed.
 */
function getLadder(participant: ReturnType<typeof findParticipantByOwner>): QualityRung[] {
    if (!participant) return [];

    const maxHeight = participant.maxResolution?.height || 2160;
    const rungs = getAllowedQualities()
        .filter((quality): quality is RealQuality => quality !== "auto")
        .map(quality => ({
            quality,
            ...getTargetSize(quality, participant.maxResolution),
        }))
        .filter(rung => rung.height <= maxHeight + 1)
        .sort((a, b) => b.height - a.height);

    // Source and a named quality can resolve to the same size. Keep one.
    return rungs.filter((rung, index) => index === 0 || rung.height < rungs[index - 1].height);
}

function dispatchSize(streamId: string, size: Size, zoom = 1) {
    // Wait for Discord's own VIDEO_SIZE_UPDATE handler to finish before overriding it.
    queueMicrotask(() => {
        try {
            FluxDispatcher.dispatch({
                type: "VIDEO_SIZE_UPDATE",
                streamId,
                dimensions: size,
                zoom,
                __viewerStreamForced: true,
            } as any);
        } catch (error) {
            logger.error("Failed to apply stream quality", error);
        }
    });
}

function applyQuality(ownerId: string, reset = false) {
    const participant = findParticipantByOwner(ownerId);
    if (!participant) return;

    const streamId = participant.streamId ?? participant.id;
    if (!streamId) return;

    if (hasAutoQuality()) {
        qualityIndex.delete(ownerId);
        const last = lastRealSize.get(streamId);
        if (last) dispatchSize(streamId, last, last.zoom ?? 1);
        return;
    }

    const ladder = getLadder(participant);
    if (ladder.length === 0) return;

    if (reset) qualityIndex.delete(ownerId);

    const index = Math.min(qualityIndex.get(ownerId) ?? 0, ladder.length - 1);
    qualityIndex.set(ownerId, index);
    dispatchSize(streamId, ladder[index]);
}

function getStatsStore(): MediaEngineStatsStoreLike | null {
    if (statsStore === undefined) {
        try {
            statsStore = findStoreLazy("MediaEngineStatsStore") as MediaEngineStatsStoreLike;
        } catch (error) {
            logger.warn("Media stats are unavailable; quality fallback will stay on the best quality", error);
            statsStore = null;
        }
    }

    return statsStore ?? null;
}

function getStreamConnection(ownerId: string) {
    try {
        const engine = MediaEngineStore.getMediaEngine();
        if (!engine?.connections) return null;

        for (const connection of engine.connections) {
            if (connection.context !== "stream") continue;
            if ((connection.streamUserId ?? connection.userId) === ownerId) return connection;
        }
    } catch (error) {
        logger.error("Failed to find the stream connection", error);
    }

    return null;
}

function getStreamStats(ownerId: string) {
    const connection = getStreamConnection(ownerId);
    if (!connection) return null;

    try {
        return getStatsStore()?.getAccumulatedPerformanceStats(
            connection.mediaEngineConnectionId,
            ownerId,
            "short"
        ) ?? null;
    } catch (error) {
        logger.error("Failed to read stream stats", error);
        return null;
    }
}

function setLocalVolumeDirect(ownerId: string, volume: number) {
    try {
        const engine = MediaEngineStore.getMediaEngine();
        if (!engine?.connections) return;

        for (const connection of engine.connections) {
            if (connection.context === "stream") connection.setLocalVolume(ownerId, volume);
        }
    } catch (error) {
        logger.error("Failed to set stream volume directly", error);
    }
}

function dispatchLocalVolume(ownerId: string, volume: number) {
    FluxDispatcher.dispatch({
        type: "AUDIO_SET_LOCAL_VOLUME",
        context: "stream",
        userId: ownerId,
        volume,
    } as any);
}

function applyStreamVolume(ownerId: string, force = false) {
    const target = settings.store.streamVolume;
    const connection = getStreamConnection(ownerId);

    // Also reapply when Discord replaces the connection or resets the stored volume.
    // Native connections store the percent, web connections store the multiplier.
    const storedVolume = connection?.localVolumes?.[ownerId];
    const volumeIsSet = !connection || storedVolume === target || storedVolume === target / 100;
    if (
        !force
        && appliedVolume.get(ownerId) === target
        && appliedConnection.get(ownerId) === (connection ?? null)
        && volumeIsSet
    ) {
        return;
    }

    // Video size updates can fire many times per second.
    const now = Date.now();
    if (!force && now - (lastVolumeAttempt.get(ownerId) ?? 0) < 1_000) return;

    try {
        lastVolumeAttempt.set(ownerId, now);

        if (target > 100) {
            // Discord syncs AUDIO_SET_LOCAL_VOLUME through audioContextSettings. Values
            // above 100% get corrupted by that sync and come back as a near-zero volume.
            // Repair old synced values with 100%, then boost only the live connection so
            // the boost never enters the synced setting.
            if (!syncedVolumeRepaired.has(ownerId)) {
                dispatchLocalVolume(ownerId, 100);
                syncedVolumeRepaired.add(ownerId);
            }

            if (connection) connection.setLocalVolume(ownerId, target);
            else setLocalVolumeDirect(ownerId, target);
        } else {
            dispatchLocalVolume(ownerId, target);
            connection?.setLocalVolume(ownerId, target);
        }

        appliedVolume.set(ownerId, target);
        appliedConnection.set(ownerId, connection ?? null);
        logger.info(`Stream volume set to ${target}%`);
    } catch (error) {
        logger.error("Failed to dispatch stream volume", error);
        setLocalVolumeDirect(ownerId, target);
        appliedVolume.set(ownerId, target);
        appliedConnection.set(ownerId, connection ?? null);
    }
}

function reapplyBoostedStreamVolumes() {
    const target = settings.store.streamVolume;
    if (target <= 100) return;

    try {
        for (const participant of getStreamParticipants()) {
            const ownerId = participant.stream.ownerId;
            const connection = getStreamConnection(ownerId);
            if (connection) {
                connection.setLocalVolume(ownerId, target);
                appliedVolume.set(ownerId, target);
                appliedConnection.set(ownerId, connection);
            } else {
                setLocalVolumeDirect(ownerId, target);
            }
        }
    } catch (error) {
        logger.error("Failed to reapply boosted stream volume", error);
    }
}

function teardownStreamGain(output: StreamAudioOutput) {
    const graph = streamGains.get(output);
    if (!graph) return;

    streamGains.delete(output);

    try {
        graph.source.disconnect();
        graph.gain.disconnect();
    } catch { }

    try {
        output.updateAudioElement = graph.originalUpdate;
        graph.originalUpdate.call(output);
    } catch { }

    // Discord's audio context is shared, so put its output device back.
    const setSinkId = (graph.context as any).setSinkId;
    if (graph.sinkId !== undefined && typeof setSinkId === "function") {
        void setSinkId.call(graph.context, graph.originalSinkId ?? "").catch(() => { });
    }
}

function teardownAllStreamGains() {
    for (const output of [...streamGains.keys()]) {
        teardownStreamGain(output);
    }
}

function updateStreamGain(output: StreamAudioOutput) {
    const graph = streamGains.get(output);
    if (!graph) return;

    // The gain node is the boost. Discord's slider still mutes at 0, but its
    // intermediate values must not scale the boost down.
    const muted = output._mute || output._volume === 0;
    graph.gain.gain.value = muted ? 0 : settings.store.streamVolume / 100;
}

function applyStreamSink(graph: StreamGainGraph) {
    const sinkId = graph.output.sinkId;
    const currentSink = (graph.context as any).sinkId as string | undefined;
    if (!sinkId || sinkId === currentSink || sinkId === graph.sinkId) return;

    graph.sinkId = sinkId;
    const setSinkId = (graph.context as any).setSinkId;
    if (typeof setSinkId !== "function") {
        logger.warn("AudioContext.setSinkId is unavailable; stream boost uses the default output");
        return;
    }

    void setSinkId.call(graph.context, sinkId === "default" ? "" : sinkId).catch((error: unknown) => {
        logger.warn("Failed to route stream boost to the output device", error);
    });
}

function pruneStreamGains() {
    for (const [output, graph] of streamGains) {
        const connection = getStreamConnection(graph.ownerId) as any;
        const outputs = Object.values(connection?.outputs ?? {}) as StreamAudioOutput[];
        if (!outputs.includes(output)) teardownStreamGain(output);
    }
}

function applyStreamGain(ownerId: string) {
    const target = settings.store.streamVolume;
    const connection = getStreamConnection(ownerId) as any;
    const outputs = (connection?.outputs ?? {}) as Record<string, StreamAudioOutput>;
    const outputKeys = Object.keys(outputs);

    // Stream outputs are keyed by user id. Only use a single output as a
    // fallback, and never touch outputs from a voice connection.
    const output = outputs[ownerId] ?? (outputKeys.length === 1 ? outputs[outputKeys[0]] : undefined);

    if (!output) {
        for (const [graphOutput, graph] of streamGains) {
            if (graph.ownerId === ownerId) teardownStreamGain(graphOutput);
        }
        return;
    }

    const audioElement = output.audioElement;
    const context = output.audioContext;
    const stream = output.stream;
    const originalUpdate = output.updateAudioElement;
    if (!audioElement || !context || !stream || !originalUpdate) return;

    if (target <= 100) {
        teardownStreamGain(output);
        return;
    }

    // Never mute the element until the stream actually has audio.
    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack) return;

    let graph = streamGains.get(output);
    if (graph && graph.track !== audioTrack) {
        // Discord replaced the audio track; the old source node is silent now.
        teardownStreamGain(output);
        graph = undefined;
    }

    if (!graph) {
        try {
            const source = context.createMediaStreamSource(stream);
            const gain = context.createGain();
            source.connect(gain).connect(context.destination);

            // Discord plays the stream through this <audio> element. Silence it
            // and play the same MediaStream through the gain node instead.
            output.updateAudioElement = () => {
                originalUpdate.call(output);
                audioElement.volume = 0;
                updateStreamGain(output);
            };

            graph = {
                context,
                source,
                gain,
                output,
                ownerId,
                track: audioTrack,
                originalUpdate,
                originalSinkId: (context as any).sinkId,
                sinkId: undefined,
            };
            streamGains.set(output, graph);
            logger.info(`Stream volume booster attached for ${ownerId}`);
        } catch (error) {
            logger.error("Failed to attach stream volume booster", error);
            return;
        }
    }

    const activeGraph = graph;
    audioElement.volume = 0;
    updateStreamGain(output);

    if (activeGraph.context.state === "suspended") {
        void activeGraph.context.resume().then(() => {
            if (activeGraph.context.state !== "running" && streamGains.get(output) === activeGraph) {
                logger.warn("Stream volume booster could not start; restoring normal stream audio");
                teardownStreamGain(output);
            }
        }).catch((error: unknown) => {
            logger.warn("Failed to start the stream volume booster", error);
            teardownStreamGain(output);
        });
    }

    applyStreamSink(activeGraph);
}

function applyDucking() {
    try {
        const engine = MediaEngineStore.getMediaEngine();
        if (!engine?.connections) return;

        for (const connection of engine.connections) {
            if (connection.context !== "stream") continue;

            if (settings.store.preventDucking) {
                // attenuationFactor is (100 - value) / 100, so 0 disables ducking.
                if (connection.isAttenuating()) {
                    connection.setAttenuation(0, false, false);
                    duckingFixed.add(connection);
                }
            } else if (duckingFixed.has(connection)) {
                // Restore Discord's default when the option is turned back off.
                connection.setAttenuation(50, false, true);
                duckingFixed.delete(connection);
            }
        }
    } catch (error) {
        logger.error("Failed to adjust stream ducking", error);
    }
}

function applyStreamAudio(ownerId: string, force = false) {
    applyStreamVolume(ownerId, force);
    applyStreamGain(ownerId);
    applyDucking();
}

function applyStreamAudioAll() {
    for (const participant of getStreamParticipants()) {
        applyStreamAudio(participant.stream.ownerId);
    }

    pruneStreamGains();
}

function onVideoSizeUpdate(event: VideoSizeEvent) {
    if (!event?.streamId || event.__viewerStreamForced) return;

    const { dimensions } = event;
    if (!dimensions?.width || !dimensions?.height) return;

    lastRealSize.set(event.streamId, {
        width: dimensions.width,
        height: dimensions.height,
        zoom: event.zoom,
    });

    const participant = findParticipantByStreamId(event.streamId);
    if (!participant) return;

    const ownerId = participant.stream.ownerId;
    applyStreamAudio(ownerId);

    if (hasAutoQuality()) return;

    const ladder = getLadder(participant);
    if (ladder.length === 0) return;

    const index = Math.min(qualityIndex.get(ownerId) ?? 0, ladder.length - 1);
    const target = ladder[index];
    const zoomChanged = event.zoom != null && event.zoom !== 1;
    if (dimensions.width !== target.width || dimensions.height !== target.height || zoomChanged) {
        dispatchSize(event.streamId, target);
    }
}

function monitorQuality() {
    if (hasAutoQuality()) return;

    const now = Date.now();

    for (const participant of getStreamParticipants()) {
        const ownerId = participant.stream.ownerId;
        const ladder = getLadder(participant);
        if (ladder.length < 2) continue;

        let index = Math.min(qualityIndex.get(ownerId) ?? 0, ladder.length - 1);
        const current = ladder[index];
        const stats = getStreamStats(ownerId);

        if (!stats || (stats.numDatapoints ?? 0) < 2) continue;

        const packetLoss = stats.packetLossRate ?? 0;
        const height = stats.resolution ?? 0;
        const frameRate = stats.frameRate ?? 0;
        const isBad = packetLoss > 0.06
            || (height > 0 && height < current.height * 0.7)
            || (frameRate > 0 && frameRate < 10);

        const lastChange = lastQualityChange.get(ownerId) ?? 0;

        if (isBad) {
            goodSince.delete(ownerId);

            if (index < ladder.length - 1 && now - lastChange > 5_000) {
                index++;
                qualityIndex.set(ownerId, index);
                lastQualityChange.set(ownerId, now);
                applyQuality(ownerId);
                logger.info(`Connection is struggling; stream quality dropped to ${ladder[index].quality}`);
            }

            continue;
        }

        if (!goodSince.has(ownerId)) goodSince.set(ownerId, now);

        if (
            index > 0
            && now - lastChange > 15_000
            && now - (goodSince.get(ownerId) ?? now) > 10_000
        ) {
            index--;
            qualityIndex.set(ownerId, index);
            lastQualityChange.set(ownerId, now);
            goodSince.delete(ownerId);
            applyQuality(ownerId);
            logger.info(`Connection is stable; stream quality raised to ${ladder[index].quality}`);
        }
    }
}

function resetQualityState() {
    qualityIndex.clear();
    lastQualityChange.clear();
    goodSince.clear();
    reapplyAll();
}

function reapplyAll() {
    for (const participant of getStreamParticipants()) {
        const ownerId = participant.stream.ownerId;
        applyQuality(ownerId, true);
        applyStreamAudio(ownerId, true);
    }
}

function reapplyVolume() {
    appliedVolume.clear();
    appliedConnection.clear();
    lastVolumeAttempt.clear();

    for (const participant of getStreamParticipants()) {
        applyStreamAudio(participant.stream.ownerId, true);
    }
}

const streamContextPatch: NavContextMenuPatchCallback = (children, props: { stream?: { ownerId?: string; }; }) => {
    const ownerId = props?.stream?.ownerId;
    if (!ownerId) return;

    applyStreamAudio(ownerId);

    const selected = getAllowedQualities();

    children.push(
        <Menu.MenuSeparator />,
        <Menu.MenuControlItem
            id="viewer-stream-boost"
            label="Stream Boost"
            control={(props, ref) => (
                <Menu.MenuSliderControl
                    ref={ref}
                    {...props}
                    minValue={100}
                    maxValue={500}
                    value={settings.store.streamVolume}
                    onChange={debounce((value: number) => {
                        settings.store.streamVolume = value;
                    }, 100)}
                    renderValue={(value: number) => `${value}%`}
                />
            )}
        />,
        <Menu.MenuItem
            id="viewer-stream-quality"
            label={`Stream Quality (${describeQualities(selected)})`}
        >
            {QUALITY_OPTIONS.map(option => (
                <Menu.MenuCheckboxItem
                    key={option.value}
                    id={`viewer-stream-quality-${option.value}`}
                    label={option.label}
                    checked={selected.includes(option.value)}
                    action={() => {
                        const next = toggleQuality(selected, option.value);
                        settings.store.allowedQualities = next;
                        resetQualityState();
                        showToast({ text: `Allowed stream quality: ${describeQualities(next)}` });
                    }}
                />
            ))}
        </Menu.MenuItem>
    );
};

export default definePlugin({
    name: "ViewerStream",
    description: "Choose which stream qualities you allow, fall back automatically on a bad connection, boost stream audio, and stop Discord from ducking it.",
    tags: ["Voice", "Media"],
    authors: [{ name: "achrafguemati", id: 1566179859367989291n }],
    settings,

    contextMenus: {
        "stream-context": streamContextPatch,
    },

    start() {
        FluxDispatcher.subscribe("VIDEO_SIZE_UPDATE" as any, onVideoSizeUpdate as any);
        FluxDispatcher.subscribe("USER_SETTINGS_PROTO_UPDATE" as any, reapplyBoostedStreamVolumes as any);
        SettingsStore.addChangeListener("plugins.ViewerStream.allowedQualities", resetQualityState);
        SettingsStore.addChangeListener("plugins.ViewerStream.streamVolume", reapplyVolume);
        SettingsStore.addChangeListener("plugins.ViewerStream.preventDucking", applyDucking);

        qualityTimer = setInterval(() => {
            // Apply audio on every tick so streams that started before the plugin
            // had a connection still get the saved volume.
            applyStreamAudioAll();
            monitorQuality();
        }, 3_000);
    },

    stop() {
        FluxDispatcher.unsubscribe("VIDEO_SIZE_UPDATE" as any, onVideoSizeUpdate as any);
        FluxDispatcher.unsubscribe("USER_SETTINGS_PROTO_UPDATE" as any, reapplyBoostedStreamVolumes as any);
        SettingsStore.removeChangeListener("plugins.ViewerStream.allowedQualities", resetQualityState);
        SettingsStore.removeChangeListener("plugins.ViewerStream.streamVolume", reapplyVolume);
        SettingsStore.removeChangeListener("plugins.ViewerStream.preventDucking", applyDucking);

        if (qualityTimer) {
            clearInterval(qualityTimer);
            qualityTimer = null;
        }

        teardownAllStreamGains();
        qualityIndex.clear();
        lastQualityChange.clear();
        goodSince.clear();
        lastRealSize.clear();
        appliedVolume.clear();
        appliedConnection.clear();
        lastVolumeAttempt.clear();
        syncedVolumeRepaired.clear();
    },
});
