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
import { Logger } from "@utils/Logger";
import definePlugin, { makeRange, OptionType } from "@utils/types";
import {
    ChannelRTCStore,
    FluxDispatcher,
    MediaEngineStore,
    Menu,
    SelectedChannelStore,
    showToast,
} from "@webpack/common";

const logger = new Logger("ViewerStream");

type Quality = "auto" | "source" | "1440p" | "1080p" | "720p" | "480p" | "360p";

const QUALITY_SIZES: Record<Exclude<Quality, "auto">, { width: number; height: number; }> = {
    source: { width: 3840, height: 2160 },
    "1440p": { width: 2560, height: 1440 },
    "1080p": { width: 1920, height: 1080 },
    "720p": { width: 1280, height: 720 },
    "480p": { width: 854, height: 480 },
    "360p": { width: 640, height: 360 },
};

/** The last real size Discord reported for a stream, used to restore Auto. */
const lastRealSize = new Map<string, { width: number; height: number; zoom?: number; }>();
/** Stream connections we already boosted, so a manual volume change is left alone. */
const boostedAudio = new WeakMap<object, Set<string>>();
/** Stream connections whose ducking we disabled, so it can be restored. */
const duckingFixed = new WeakSet<object>();

interface VideoSizeEvent {
    type: "VIDEO_SIZE_UPDATE";
    streamId: string;
    dimensions: { width: number; height: number; };
    zoom?: number;
    /** Marks events this plugin dispatched, so they are not processed again. */
    __viewerStreamForced?: boolean;
}

const QUALITY_OPTIONS: Array<{ label: string; value: Quality; default?: boolean; }> = [
    { label: "Auto (recommended)", value: "auto", default: true },
    { label: "Source (original)", value: "source" },
    { label: "1440p", value: "1440p" },
    { label: "1080p", value: "1080p" },
    { label: "720p", value: "720p" },
    { label: "480p", value: "480p" },
    { label: "360p (data saver)", value: "360p" },
];

const settings = definePluginSettings({
    defaultQuality: {
        type: OptionType.SELECT,
        description: "Quality used for every stream you watch. Your choice is saved and reused automatically. You can also change it by right-clicking a stream.",
        options: QUALITY_OPTIONS,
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

function getQuality(): Quality {
    return settings.store.defaultQuality as Quality;
}

function getTargetSize(
    quality: Exclude<Quality, "auto">,
    maxResolution?: { width: number; height: number; }
) {
    if (quality === "source" && maxResolution?.width && maxResolution.height) {
        return maxResolution;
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
    return getStreamParticipants().find(p => p.stream.ownerId === ownerId) ?? null;
}

function findParticipantByStreamId(streamId: string) {
    return getStreamParticipants().find(p => p.streamId === streamId || p.id === streamId) ?? null;
}

function dispatchSize(streamId: string, size: { width: number; height: number; }, zoom = 1) {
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

function applyQuality(ownerId: string) {
    const participant = findParticipantByOwner(ownerId);
    if (!participant) return;

    const streamId = participant.streamId ?? participant.id;
    if (!streamId) return;

    const quality = getQuality();
    if (quality === "auto") {
        const last = lastRealSize.get(streamId);
        if (last) dispatchSize(streamId, last, last.zoom ?? 1);
        return;
    }

    dispatchSize(streamId, getTargetSize(quality, participant.maxResolution));
}

function applyStreamAudio(ownerId: string, force = false) {
    try {
        const engine = MediaEngineStore.getMediaEngine();
        if (!engine?.connections) return;

        for (const connection of engine.connections) {
            if (connection.context !== "stream") continue;

            try {
                const target = settings.store.streamVolume;
                // getLocalVolume returns a multiplier, so 0.18 is Discord's 18% default.
                const current = connection.getLocalVolume(ownerId);

                let applied = boostedAudio.get(connection);
                if (!applied) {
                    applied = new Set();
                    boostedAudio.set(connection, applied);
                }

                if (target > 100) {
                    // Boost once per connection. If the user then lowers the volume
                    // manually, leave it alone until they change the setting again.
                    if (force || !applied.has(ownerId) || Math.abs(current - 0.18) < 0.001) {
                        if (Math.abs(current * 100 - target) > 0.5) {
                            connection.setLocalVolume(ownerId, target);
                        }
                        applied.add(ownerId);
                    }
                } else if (force) {
                    // The user changed the setting back to 100%, so undo a boost.
                    if (Math.abs(current * 100 - target) > 0.5) {
                        connection.setLocalVolume(ownerId, target);
                    }
                    applied.add(ownerId);
                } else if (Math.abs(current - 0.18) < 0.001) {
                    // At 100%, only replace Discord's 18% stream default.
                    connection.setLocalVolume(ownerId, 100);
                }

                // attenuationFactor is (100 - value) / 100, so 0 disables ducking.
                if (settings.store.preventDucking) {
                    if (connection.isAttenuating()) {
                        connection.setAttenuation(0, false, false);
                        duckingFixed.add(connection);
                    }
                } else if (duckingFixed.has(connection)) {
                    // Restore Discord's default when the option is turned back off.
                    connection.setAttenuation(50, false, true);
                    duckingFixed.delete(connection);
                }
            } catch (error) {
                logger.error("Failed to adjust stream audio", error);
            }
        }
    } catch (error) {
        logger.error("Failed to reach the media engine", error);
    }
}

function onVideoSizeUpdate(event: VideoSizeEvent) {
    if (!event?.streamId || event.__viewerStreamForced) return;

    const { dimensions } = event;
    if (!dimensions?.width || !dimensions?.height) return;

    lastRealSize.set(event.streamId, { width: dimensions.width, height: dimensions.height, zoom: event.zoom });

    const participant = findParticipantByStreamId(event.streamId);
    if (!participant) return;

    const ownerId = participant.stream.ownerId;
    applyStreamAudio(ownerId);

    const quality = getQuality();
    if (quality === "auto") return;

    const target = getTargetSize(quality, participant.maxResolution);
    const zoomChanged = event.zoom != null && event.zoom !== 1;
    if (dimensions.width !== target.width || dimensions.height !== target.height || zoomChanged) {
        dispatchSize(event.streamId, target);
    }
}

function reapplyAll() {
    for (const participant of getStreamParticipants()) {
        applyQuality(participant.stream.ownerId);
        applyStreamAudio(participant.stream.ownerId);
    }
}

function reapplyVolume() {
    for (const participant of getStreamParticipants()) {
        applyStreamAudio(participant.stream.ownerId, true);
    }
}

const streamContextPatch: NavContextMenuPatchCallback = (children, props: { stream?: { ownerId?: string; }; }) => {
    const ownerId = props?.stream?.ownerId;
    if (!ownerId) return;

    applyStreamAudio(ownerId);

    const current = getQuality();

    children.push(
        <Menu.MenuSeparator />,
        <Menu.MenuItem
            id="viewer-stream-quality"
            label="Stream Quality"
        >
            {QUALITY_OPTIONS.map(option => (
                <Menu.MenuRadioItem
                    key={option.value}
                    id={`viewer-stream-quality-${option.value}`}
                    group="viewer-stream-quality"
                    label={option.label}
                    checked={current === option.value}
                    action={() => {
                        // One saved choice: the menu updates the same setting used
                        // for every stream, so it is reused after a restart.
                        settings.store.defaultQuality = option.value;
                        applyQuality(ownerId);
                        showToast({ text: `Stream quality saved: ${option.label}` });
                    }}
                />
            ))}
        </Menu.MenuItem>
    );
};

export default definePlugin({
    name: "ViewerStream",
    description: "Choose the quality you watch a stream at, boost stream audio, and stop Discord from ducking it.",
    tags: ["Voice", "Media"],
    authors: [{ name: "achrafguemati", id: 1566179859367989291n }],
    settings,

    contextMenus: {
        "stream-context": streamContextPatch,
    },

    start() {
        FluxDispatcher.subscribe("VIDEO_SIZE_UPDATE" as any, onVideoSizeUpdate as any);
        SettingsStore.addChangeListener("plugins.ViewerStream.defaultQuality", reapplyAll);
        SettingsStore.addChangeListener("plugins.ViewerStream.streamVolume", reapplyVolume);
        SettingsStore.addChangeListener("plugins.ViewerStream.preventDucking", reapplyAll);
    },

    stop() {
        FluxDispatcher.unsubscribe("VIDEO_SIZE_UPDATE" as any, onVideoSizeUpdate as any);
        SettingsStore.removeChangeListener("plugins.ViewerStream.defaultQuality", reapplyAll);
        SettingsStore.removeChangeListener("plugins.ViewerStream.streamVolume", reapplyVolume);
        SettingsStore.removeChangeListener("plugins.ViewerStream.preventDucking", reapplyAll);

        lastRealSize.clear();
    },
});
