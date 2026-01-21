const express = require('express')
const pool = require('../db')

const router = express.Router()

const GRID_ID = '00000000-0000-0000-0000-000000000001'
const GRID_NAME = 'principal'

const normalizeCell = (cell) => ({
  type: cell?.type || 'empty',
  stamp: cell?.stamp || null,
  w: cell?.w ?? null,
  h: cell?.h ?? null,
  head: cell?.head ?? false,
})

router.get('/versions', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, saved_at
       FROM layout_versions
       WHERE grid_id = $1
       ORDER BY saved_at DESC
       LIMIT 20`,
      [GRID_ID],
    )
    return res.json({
      versions: result.rows.map((row) => ({
        id: row.id,
        savedAt: row.saved_at,
      })),
    })
  } catch (error) {
    console.error('Layout versions fetch error:', error)
    return res.status(500).json({ message: 'Error cargando historial.' })
  }
})

router.get('/versions/:id', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT snapshot
       FROM layout_versions
       WHERE id = $1 AND grid_id = $2`,
      [req.params.id, GRID_ID],
    )

    if (result.rowCount === 0) {
      return res.status(404).json({ message: 'Versión no encontrada.' })
    }

    return res.json({ snapshot: result.rows[0].snapshot })
  } catch (error) {
    console.error('Layout version fetch error:', error)
    return res.status(500).json({ message: 'Error cargando versión.' })
  }
})

const buildSnapshot = (grid, rows, cols, wallCol) => ({
  grid,
  rows,
  cols,
  wallCol: wallCol ?? 0,
})

router.get('/grid', async (req, res) => {
  try {
    const gridResult = await pool.query(
      'SELECT id, name, rows, cols, wall_col FROM layout_grids WHERE id = $1',
      [GRID_ID],
    )

    if (gridResult.rowCount === 0) {
      return res.status(404).json({ message: 'Tablero no encontrado.' })
    }

    const gridMeta = gridResult.rows[0]
    const cellsResult = await pool.query(
      `SELECT row_idx, col_idx, type, stamp, w, h, head
       FROM layout_cells
       WHERE grid_id = $1`,
      [GRID_ID],
    )

    const grid = Array.from({ length: gridMeta.rows }, () =>
      Array.from({ length: gridMeta.cols }, () => ({ type: 'empty' })),
    )

    cellsResult.rows.forEach((cell) => {
      if (!grid[cell.row_idx]) return
      grid[cell.row_idx][cell.col_idx] = {
        type: cell.type,
        stamp: cell.stamp || undefined,
        w: cell.w ?? undefined,
        h: cell.h ?? undefined,
        head: cell.head,
      }
    })

    return res.json({
      grid: {
        id: gridMeta.id,
        name: gridMeta.name,
        rows: gridMeta.rows,
        cols: gridMeta.cols,
        wallCol: gridMeta.wall_col,
        cells: grid,
      },
    })
  } catch (error) {
    console.error('Layout fetch error:', error)
    return res.status(500).json({ message: 'Error cargando el tablero.' })
  }
})

router.put('/grid', async (req, res) => {
  const { grid, rows, cols, wallCol, saveVersion } = req.body || {}

  if (!Array.isArray(grid) || typeof rows !== 'number' || typeof cols !== 'number') {
    return res.status(400).json({ message: 'Formato de tablero inválido.' })
  }

  if (grid.length !== rows || grid.some((row) => !Array.isArray(row) || row.length !== cols)) {
    return res.status(400).json({ message: 'Dimensiones del tablero inválidas.' })
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO layout_grids (id, name, rows, cols, wall_col)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name,
           rows = EXCLUDED.rows,
           cols = EXCLUDED.cols,
           wall_col = EXCLUDED.wall_col`,
      [GRID_ID, GRID_NAME, rows, cols, wallCol ?? 0],
    )

    await client.query('DELETE FROM layout_cells WHERE grid_id = $1', [GRID_ID])

    const values = []
    const params = [GRID_ID]
    let idx = 2

    grid.forEach((row, rIdx) => {
      row.forEach((cell, cIdx) => {
        const normalized = normalizeCell(cell)
        values.push(`($1, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++})`)
        params.push(
          rIdx,
          cIdx,
          normalized.type,
          normalized.stamp,
          normalized.w,
          normalized.h,
          normalized.head,
        )
      })
    })

    if (values.length > 0) {
      await client.query(
        `INSERT INTO layout_cells (grid_id, row_idx, col_idx, type, stamp, w, h, head)
         VALUES ${values.join(',')}`,
        params,
      )
    }

    if (saveVersion === true) {
      await client.query(
        'INSERT INTO layout_versions (grid_id, snapshot) VALUES ($1, $2)',
        [GRID_ID, buildSnapshot(grid, rows, cols, wallCol)],
      )

      await client.query(
        `DELETE FROM layout_versions
         WHERE id NOT IN (
           SELECT id FROM layout_versions
           WHERE grid_id = $1
           ORDER BY saved_at DESC
           LIMIT 20
         )
         AND grid_id = $1`,
        [GRID_ID],
      )
    }

    await client.query('COMMIT')
    return res.json({ message: 'Tablero guardado.' })
  } catch (error) {
    await client.query('ROLLBACK')
    console.error('Layout save error:', error)
    return res.status(500).json({ message: 'Error guardando el tablero.' })
  } finally {
    client.release()
  }
})

module.exports = router
