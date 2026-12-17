package net.b3rt1c.music

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.webkit.WebView
import androidx.core.content.ContextCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata as ItemMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

internal object WidgetBridge {
    @Volatile
    var webView: WebView? = null

    fun send(action: String, seconds: Double? = null) {
        val view = webView ?: return
        val call = if (seconds == null) {
            "window.__musicaWidget && window.__musicaWidget(${JSONObject.quote(action)})"
        } else {
            "window.__musicaWidget && window.__musicaWidget(${JSONObject.quote(action)}, $seconds)"
        }
        view.post { view.evaluateJavascript(call, null) }
    }

    fun event(queueIndex: Int, position: Double, duration: Double, state: String) {
        val view = webView ?: return
        val call = "window.__musicaNative && window.__musicaNative($queueIndex, $position, $duration, ${JSONObject.quote(state)})"
        view.post { view.evaluateJavascript(call, null) }
    }

    fun pip(active: Boolean) {
        val view = webView ?: return
        view.post {
            view.evaluateJavascript("window.__musicaPip && window.__musicaPip($active)", null)
        }
    }
}

class PlaybackBridge(private val activity: MainActivity) {
    @android.webkit.JavascriptInterface
    fun update(json: String) {
        activity.runOnUiThread {
            activity.ensureNotificationPermission()
            PlaybackService.push(activity, json)
        }
    }

    @android.webkit.JavascriptInterface
    fun command(json: String) {
        activity.runOnUiThread {
            activity.ensureNotificationPermission()
            PlaybackService.command(activity, json)
        }
    }

    @android.webkit.JavascriptInterface
    fun clear() {
        activity.runOnUiThread {
            PlaybackService.clear(activity)
        }
    }

    @android.webkit.JavascriptInterface
    fun enterPip(): Boolean {
        if (Build.VERSION.SDK_INT < 26) {
            return false
        }
        activity.runOnUiThread { activity.enterPip() }
        return true
    }
}

/**
 * Plays the queue itself. The page only chooses songs: once the screen locks, the WebView
 * is frozen and its audio element stops, so a song that lives here keeps going.
 */
class PlaybackService : Service() {
    private var session: MediaSession? = null
    private var exo: ExoPlayer? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var coverUrl = ""
    private var coverBitmap: Bitmap? = null
    private var coverToken = 0
    private var coversById: Map<String, String> = emptyMap()
    private var errorsInARow = 0
    /** The listener still wants music. A video can borrow the speakers without cancelling that. */
    private var userWantsPlay = false
    /** True while another app, usually a video, owns the audio output. */
    private var suspended = false
    /** Ignores the focus-clear that our own pause causes in the same turn. */
    private var yielding = false
    private val covers = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val ticker = object : Runnable {
        override fun run() {
            val player = exo ?: return
            if (!player.isPlaying) {
                return
            }
            emit("time")
            main.postDelayed(this, 1000)
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val command = intent?.getStringExtra(EXTRA_COMMAND)
        if (!command.isNullOrBlank()) {
            holding = true
            ensureSession()
            ensureForeground()
            try {
                handle(JSONObject(command))
            } catch (_: Exception) {
                // A bad command must not take the service down: the song that is already
                // playing keeps going.
            }
            return START_NOT_STICKY
        }
        val raw = intent?.getStringExtra(EXTRA_STATE)
        if (raw.isNullOrBlank()) {
            stopSelf()
            return START_NOT_STICKY
        }
        val state = Now.from(raw)
        holding = true
        ensureSession()
        apply(state)
        return START_NOT_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Closing the recents card used to stop the process. A song in progress stays up.
    }

    override fun onDestroy() {
        if (instance === this) {
            instance = null
        }
        holding = false
        main.removeCallbacks(ticker)
        exo?.release()
        exo = null
        releaseWake()
        session?.isActive = false
        session?.release()
        session = null
        covers.shutdownNow()
        super.onDestroy()
    }

    private fun handle(json: JSONObject) {
        when (json.optString("cmd")) {
            "pause" -> {
                userWantsPlay = false
                suspended = false
                exo?.pause()
                showPlayer()
            }
            "resume" -> {
                userWantsPlay = true
                startIfFree()
                showPlayer()
            }
            "seek" -> {
                val player = exo ?: return
                player.seekTo((json.optDouble("position", 0.0) * 1000).toLong().coerceAtLeast(0))
                showPlayer()
                emit("time")
            }
            "stop" -> {
                val player = exo ?: return
                userWantsPlay = false
                suspended = false
                player.pause()
                player.seekTo(0)
                showPlayer()
                emit("paused")
            }
            "volume" -> {
                exo?.volume = json.optDouble("volume", 1.0).toFloat().coerceIn(0f, 1f)
            }
            "shutdown" -> shutdown()
            "sync" -> sync(json)
        }
    }

    private fun sync(json: JSONObject) {
        val clips = parseClips(json.optJSONArray("items") ?: JSONArray())
        if (clips.isEmpty()) {
            shutdown()
            return
        }
        val player = ensurePlayer()
        player.volume = json.optDouble("volume", player.volume.toDouble()).toFloat().coerceIn(0f, 1f)
        player.repeatMode = when (json.optString("repeat", "off")) {
            "one" -> Player.REPEAT_MODE_ONE
            "all" -> Player.REPEAT_MODE_ALL
            else -> Player.REPEAT_MODE_OFF
        }
        val index = json.optInt("index", 0).coerceIn(0, clips.lastIndex)
        val restart = json.optBoolean("restart", true)
        val requested = clips[index]
        val same = !restart && player.currentMediaItem?.mediaId == requested.queueIndex.toString()
        coversById = clips.associate { it.queueIndex.toString() to it.cover }
        if (!same) {
            val positionMs = (json.optDouble("position", 0.0) * 1000).toLong().coerceAtLeast(0)
            player.setMediaItems(clips.map { it.toItem() }, index, positionMs)
            player.prepare()
        } else if (player.mediaItemCount > 0) {
            val current = player.currentMediaItemIndex.coerceAtLeast(0)
            if (player.mediaItemCount > current + 1) {
                player.removeMediaItems(current + 1, player.mediaItemCount)
            }
            player.addMediaItems(clips.drop(index + 1).map { it.toItem() })
        }
        val play = json.optBoolean("playing", false)
        if (play) {
            userWantsPlay = true
        } else if (!suspended) {
            userWantsPlay = false
        }
        if (userWantsPlay) {
            startIfFree()
        } else {
            player.pause()
        }
        showPlayer()
    }

    /** Plays only when no other app is using the speakers. Otherwise we wait and avoid the stutter. */
    private fun startIfFree() {
        val player = exo ?: return
        if (suspended || player.playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS) {
            suspended = true
            emit("interrupted")
            return
        }
        player.play()
    }

    private fun shutdown() {
        main.removeCallbacks(ticker)
        exo?.pause()
        exo?.clearMediaItems()
        releaseWake()
        holding = false
        if (Build.VERSION.SDK_INT >= 24) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
    }

    private fun ensurePlayer(): ExoPlayer {
        exo?.let { return it }
        val attrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()
        val created = ExoPlayer.Builder(this)
            .setAudioAttributes(attrs, true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setHandleAudioBecomingNoisy(true)
            .build()
        created.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (isPlaying) {
                    errorsInARow = 0
                    suspended = false
                    showPlayer()
                    main.removeCallbacks(ticker)
                    main.post(ticker)
                    emit("playing")
                } else if (!created.playWhenReady) {
                    showPlayer()
                    emit(if (suspended) "interrupted" else "paused")
                }
            }

            override fun onPlaybackSuppressionReasonChanged(playbackSuppressionReason: Int) {
                val lost = playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS
                if (lost) {
                    if (created.playWhenReady || created.isPlaying) {
                        userWantsPlay = true
                    }
                    suspended = true
                    yielding = true
                    created.pause()
                    emit("interrupted")
                    main.post { yielding = false }
                    return
                }
                if (yielding || !userWantsPlay) {
                    return
                }
                suspended = false
                main.post { if (userWantsPlay) startIfFree() }
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                when (playbackState) {
                    Player.STATE_BUFFERING -> if (created.playWhenReady) emit("buffering")
                    Player.STATE_ENDED -> emit("ended")
                }
                showPlayer()
            }

            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED) {
                    return
                }
                emit("track")
                showPlayer()
            }

            override fun onPlayerError(error: PlaybackException) {
                errorsInARow += 1
                if (errorsInARow <= 3 && created.hasNextMediaItem()) {
                    created.seekToNextMediaItem()
                    created.prepare()
                    created.play()
                    return
                }
                emit("error")
            }
        })
        created.setForegroundMode(true)
        exo = created
        return created
    }

    private fun emit(state: String) {
        val player = exo ?: return
        val index = player.currentMediaItem?.mediaId?.toIntOrNull() ?: -1
        val duration = if (player.duration > 0) player.duration / 1000.0 else 0.0
        WidgetBridge.event(index, player.currentPosition.coerceAtLeast(0L) / 1000.0, duration, state)
    }

    private fun showPlayer() {
        val player = exo ?: return
        val meta = player.mediaMetadata
        val durationMs = if (player.duration > 0) player.duration else 0L
        val playing = player.playWhenReady && player.playbackState != Player.STATE_ENDED
        apply(
            Now(
                title = meta.title?.toString()?.ifBlank { null } ?: "Música",
                artist = meta.artist?.toString() ?: "",
                album = meta.albumTitle?.toString() ?: "",
                playing = playing,
                positionMs = player.currentPosition.coerceAtLeast(0),
                durationMs = durationMs.coerceAtLeast(0),
                cover = coversById[player.currentMediaItem?.mediaId] ?: "",
            ),
        )
    }

    private fun ensureForeground() {
        if ((exo?.mediaItemCount ?: 0) > 0) {
            showPlayer()
            return
        }
        apply(Now("Música", "", "", true, 0, 0, ""))
    }

    private fun ensureSession() {
        if (session != null) {
            return
        }
        val created = MediaSession(this, "Musica")
        created.setCallback(object : MediaSession.Callback() {
            override fun onPlay() {
                val player = exo
                if (player != null) player.play() else WidgetBridge.send("play")
            }

            override fun onPause() {
                val player = exo
                if (player != null) player.pause() else WidgetBridge.send("pause")
            }

            override fun onSkipToNext() {
                val player = exo
                if (player == null) {
                    WidgetBridge.send("next")
                    return
                }
                if (player.hasNextMediaItem()) {
                    player.seekToNextMediaItem()
                } else if (player.repeatMode == Player.REPEAT_MODE_ALL && player.mediaItemCount > 0) {
                    player.seekTo(0, 0)
                }
            }

            override fun onSkipToPrevious() {
                val player = exo
                if (player == null) {
                    WidgetBridge.send("previous")
                    return
                }
                if (player.currentPosition > 3000) {
                    player.seekTo(0)
                } else if (player.hasPreviousMediaItem()) {
                    player.seekToPreviousMediaItem()
                } else {
                    player.seekTo(0)
                }
            }

            override fun onSeekTo(pos: Long) {
                val player = exo
                if (player != null) {
                    player.seekTo(pos)
                    emit("time")
                } else {
                    WidgetBridge.send("seek", pos / 1000.0)
                }
            }

            override fun onStop() {
                val player = exo
                if (player != null) player.pause() else WidgetBridge.send("pause")
            }
        })
        created.isActive = true
        session = created
    }

    private fun apply(state: Now) {
        val active = session ?: return
        if (state.cover.isNotBlank() && state.cover != coverUrl) {
            coverUrl = state.cover
            val token = ++coverToken
            covers.execute {
                val bitmap = loadCover(state.cover)
                if (token != coverToken || bitmap == null) {
                    return@execute
                }
                coverBitmap = bitmap
                main.post { if (token == coverToken) show(state) }
            }
        }
        show(state)
    }

    private fun show(state: Now) {
        val active = session ?: return
        val playback = if (state.playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED
        val speed = if (state.playing) 1f else 0f
        val actions = PlaybackState.ACTION_PLAY or
            PlaybackState.ACTION_PAUSE or
            PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_SKIP_TO_NEXT or
            PlaybackState.ACTION_SKIP_TO_PREVIOUS or
            PlaybackState.ACTION_SEEK_TO
        active.setPlaybackState(
            PlaybackState.Builder()
                .setActions(actions)
                .setState(playback, state.positionMs, speed, SystemClock.elapsedRealtime())
                .build(),
        )
        val meta = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, state.title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, state.artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, state.album)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, state.durationMs)
        coverBitmap?.let { meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) }
        active.setMetadata(meta.build())
        holdWake(state.playing)
        val notification = notification(state)
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (_: Exception) {
            // The notification permission is still missing. The next update retries.
        }
    }

    private fun notification(state: Now): Notification {
        if (Build.VERSION.SDK_INT >= 26) {
            val manager = getSystemService(NotificationManager::class.java)
            if (manager.getNotificationChannel(CHANNEL_ID) == null) {
                val channel = NotificationChannel(CHANNEL_ID, "Reproducción", NotificationManager.IMPORTANCE_LOW)
                channel.setShowBadge(false)
                channel.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                manager.createNotificationChannel(channel)
            }
        }
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = if (Build.VERSION.SDK_INT >= 26) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            Notification.Builder(this)
        }
        val active = session
        builder
            .setSmallIcon(R.drawable.ic_stat_music)
            .setContentTitle(state.title)
            .setContentText(state.artist)
            .setSubText(state.album)
            .setContentIntent(open)
            .setOngoing(state.playing)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_TRANSPORT)
        coverBitmap?.let { builder.setLargeIcon(it) }
        if (active != null) {
            builder.setStyle(Notification.MediaStyle().setMediaSession(active.sessionToken))
        }
        return builder.build()
    }

    private fun holdWake(playing: Boolean) {
        if (!playing) {
            releaseWake()
            return
        }
        val lock = wakeLock ?: (getSystemService(POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Musica:playback")
            .also {
                it.setReferenceCounted(false)
                wakeLock = it
            }
        if (!lock.isHeld) {
            lock.acquire(6 * 60 * 60 * 1000L)
        }
    }

    private fun releaseWake() {
        val lock = wakeLock
        if (lock != null && lock.isHeld) {
            lock.release()
        }
    }

    private fun loadCover(address: String): Bitmap? {
        return try {
            val connection = (URL(address).openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 8000
                instanceFollowRedirects = true
            }
            connection.inputStream.use { stream ->
                val decoded = BitmapFactory.decodeStream(stream) ?: return null
                if (decoded.width <= 512 && decoded.height <= 512) {
                    decoded
                } else {
                    Bitmap.createScaledBitmap(decoded, 512, 512, true)
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun parseClips(array: JSONArray): List<Clip> {
        val clips = ArrayList<Clip>(array.length())
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val url = item.optString("url")
            if (url.isBlank()) {
                continue
            }
            clips.add(
                Clip(
                    queueIndex = item.optInt("queueIndex", i),
                    url = url,
                    title = item.optString("title", "Música"),
                    artist = item.optString("artist", ""),
                    album = item.optString("album", ""),
                    cover = item.optString("cover", ""),
                    mime = item.optString("mime", ""),
                ),
            )
        }
        return clips
    }

    private data class Clip(
        val queueIndex: Int,
        val url: String,
        val title: String,
        val artist: String,
        val album: String,
        val cover: String,
        val mime: String,
    ) {
        fun toItem(): MediaItem {
            val meta = ItemMetadata.Builder()
                .setTitle(title)
                .setArtist(artist)
                .setAlbumTitle(album)
                .build()
            val builder = MediaItem.Builder()
                .setUri(url)
                .setMediaId(queueIndex.toString())
                .setMediaMetadata(meta)
            if (mime.isNotBlank()) {
                builder.setMimeType(mime)
            }
            return builder.build()
        }
    }

    data class Now(
        val title: String,
        val artist: String,
        val album: String,
        val playing: Boolean,
        val positionMs: Long,
        val durationMs: Long,
        val cover: String,
    ) {
        companion object {
            fun from(raw: String): Now {
                val json = JSONObject(raw)
                return Now(
                    title = json.optString("title", "Música"),
                    artist = json.optString("artist", ""),
                    album = json.optString("album", ""),
                    playing = json.optBoolean("playing", false),
                    positionMs = (json.optDouble("position", 0.0) * 1000).toLong().coerceAtLeast(0),
                    durationMs = (json.optDouble("duration", 0.0) * 1000).toLong().coerceAtLeast(0),
                    cover = json.optString("cover", ""),
                )
            }
        }
    }

    companion object {
        private const val CHANNEL_ID = "playback"
        private const val NOTIFICATION_ID = 41
        private const val EXTRA_STATE = "state"
        private const val EXTRA_COMMAND = "command"

        @Volatile
        var holding = false

        @Volatile
        private var instance: PlaybackService? = null

        fun push(context: Context, json: String) {
            holding = true
            val intent = Intent(context, PlaybackService::class.java).putExtra(EXTRA_STATE, json)
            ContextCompat.startForegroundService(context, intent)
        }

        fun command(context: Context, json: String) {
            val running = instance
            if (running != null) {
                running.main.post {
                    holding = true
                    running.ensureSession()
                    try {
                        running.handle(JSONObject(json))
                    } catch (_: Exception) {
                        // Ignore a malformed command and keep the current song.
                    }
                }
                return
            }
            holding = true
            val intent = Intent(context, PlaybackService::class.java).putExtra(EXTRA_COMMAND, json)
            ContextCompat.startForegroundService(context, intent)
        }

        fun clear(context: Context) {
            val running = instance
            if (running != null) {
                running.main.post { running.shutdown() }
                return
            }
            holding = false
            context.stopService(Intent(context, PlaybackService::class.java))
        }
    }
}
