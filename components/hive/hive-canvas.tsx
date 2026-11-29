'use client'

import { useEffect, useRef, useState } from 'react'
import type { BeeView, Weather } from './hive-model'
import type { HiveScene } from './scene/hive-scene'

interface HiveCanvasProps {
  /** The bees to draw now; read every frame. */
  getViews: () => BeeView[]
  /** Weather from the plan usage; read every frame. */
  getWeather: () => Weather
  /** The configured profile names, in order; read every frame. */
  getProfiles: () => readonly string[]
  /** The MCP servers in first-use order, one flower each; read every frame. */
  getServers: () => readonly string[]
  onPick: (sessionId: string) => void
  reducedMotion: boolean
  paused: boolean
}

/**
 * Host of the 3D Hive scene.
 *
 * WHY a dynamic import: three.js is large and only this page uses it, so the
 * other pages do not load it. The scene pulls the views itself each frame,
 * so React does not re-render per frame.
 */
export function HiveCanvas({ getViews, getWeather, getProfiles, getServers, onPick, reducedMotion, paused }: HiveCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<HiveScene | null>(null)
  const getViewsRef = useRef(getViews)
  const getWeatherRef = useRef(getWeather)
  const getProfilesRef = useRef(getProfiles)
  const getServersRef = useRef(getServers)
  const onPickRef = useRef(onPick)
  const settingsRef = useRef({ reducedMotion, paused })
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    getViewsRef.current = getViews
    getWeatherRef.current = getWeather
    getProfilesRef.current = getProfiles
    getServersRef.current = getServers
    onPickRef.current = onPick
    settingsRef.current = { reducedMotion, paused }
  }, [getViews, getWeather, getProfiles, getServers, onPick, reducedMotion, paused])

  useEffect(() => {
    let cancelled = false
    import('./scene/hive-scene')
      .then(({ createHiveScene }) => {
        if (cancelled || !containerRef.current) return
        sceneRef.current = createHiveScene({
          container: containerRef.current,
          getViews: () => getViewsRef.current(),
          getWeather: () => getWeatherRef.current(),
          getProfiles: () => getProfilesRef.current(),
          getServers: () => getServersRef.current(),
          onPick: (id) => onPickRef.current(id),
        })
        // Toggles set while the scene was loading.
        sceneRef.current.setReducedMotion(settingsRef.current.reducedMotion)
        sceneRef.current.setPaused(settingsRef.current.paused)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      sceneRef.current?.dispose()
      sceneRef.current = null
    }
  }, [])

  useEffect(() => { sceneRef.current?.setReducedMotion(reducedMotion) }, [reducedMotion])
  useEffect(() => { sceneRef.current?.setPaused(paused) }, [paused])

  return (
    <div ref={containerRef} className="hive-canvas">
      {failed && <p className="hive-canvas-fallback">The 3D hive needs WebGL, which this browser does not offer.</p>}
    </div>
  )
}
