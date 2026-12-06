# Adding an OSE table
Same as any table, under `templates/ose/data/tables/ose/`. A 2d6 table uses `ranges`, not
`entries`, because 2d6 is not uniform; the loader rejects flat entries for any
multi-die spec. Pad the outermost bands past the natural range (`min: -20`,
`max: 30`) so a modifier still lands somewhere.
