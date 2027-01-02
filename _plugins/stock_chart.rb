# frozen_string_literal: true

require "date"
require "json"
require "open3"
require "zlib"

# Keep the visible date, sitemap and structured data on the snapshot's date.
Jekyll::Hooks.register :site, :post_read do |site|
  page = site.pages.find { |p| p.url == "/stocks/" }
  next unless page

  updated = site.data.fetch("stocks").fetch("updated")
  page.data["last_modified_at"] = updated

  # Keep the partial-year cutoff separate from the holdings date. Only
  # complete, consecutive years count toward the yearly reporting check.
  years = page.data.fetch("performance")
  keys = page.data.fetch("series").map { |series| series.fetch("key") }
  years.each_with_index do |row, index|
    year = row.fetch("year")
    valid = year.is_a?(Integer) && (index.zero? || year == years[index - 1]["year"] + 1)
    valid &&= keys.all? do |key|
      value = row.fetch(key)
      value.nil? || (value.is_a?(Numeric) && value.finite? && value >= -100)
    end
    if row["through"]
      cutoff = Date.iso8601(row["through"])
      valid &&= index == years.size - 1 && cutoff.year == year && cutoff <= site.time.to_date
    else
      valid &&= Date.new(year, 12, 31) <= site.time.to_date
    end
    raise Jekyll::Errors::FatalException, "Check the years, returns and reporting cutoff in stocks.html" unless valid
  end
  complete = years.take_while { |row| !row["through"] && keys.all? { |key| !row[key].nil? } }
  page.data["returns_complete_through"] = complete.last&.fetch("year")

  # A delayed export should never promise a date that has already passed.
  snapshot = Date.iso8601(updated)
  next_update = Date.new(snapshot.year, snapshot.month, 1).next_month
  page.data["next_stock_update"] = next_update if next_update > site.time.to_date
end

# Build the portfolio charts with the same data as their accessible tables.
module StockChart
  LAYOUT_SCRIPT = File.expand_path("../scripts/stocks/layout-cli.mjs", __dir__)

  # The columns and the table share the same order, values and sign convention.
  # Nil is unpublished. An actual zero still gets a percentage in the table.
  def stock_returns(years, series, cumulative = false)
    keys = series.map { |s| s.fetch("key") }
    years = compound_returns(years, keys) if cumulative
    values = years.flat_map { |year| year.values_at(*keys) }
    low, high, step = return_scale(values.compact)
    scale = 100.0 / (high - low)
    position = ->(value) { format("%.4f%%", (value - low) * scale) }
    ticks = low.step(high, step).map do |tick|
      { "label" => format("%g%%", tick).tr("-", "−"), "position" => position.call(tick), "zero" => tick.zero? }
    end
    rows = years.each_with_index.map do |year, index|
      returns = series.map do |item|
        key = item.fetch("key")
        value = year[key]
        next item if value.nil?

        # Keep hundredths when the series default would round the reported return.
        decimals = item.fetch("annual_decimals", 2)
        decimals = 2 if cumulative || value != value.round(decimals)
        label = format(value.zero? ? "%.*f%%" : "%+.*f%%", decimals, value).tr("-", "−")
        if cumulative
          previous = index.zero? ? 0 : years[index - 1][key]
          item.merge("formatted" => label, "from" => position.call(previous), "to" => position.call(value))
        else
          item.merge("formatted" => label, "start" => position.call([value, 0].min),
                     "length" => format("%.4f%%", value.abs * scale), "negative" => value.negative?)
        end
      end
      year.merge("returns" => returns)
    end
    { "rows" => rows, "ticks" => ticks, "missing" => values.include?(nil) }
  end

  def stock_chart(snapshot, companies)
    holdings = snapshot.fetch("holdings")
    # Reject extra precision before any bar length, pie angle or label is calculated.
    units = holdings.map { |stock| Rational(stock.fetch("weight").to_s) * 10 }
    unless units.sum == 1000 && units.all? { |n| n.positive? && n.denominator == 1 }
      raise Jekyll::Errors::FatalException, "Use positive stock weights in tenths totaling 100.0%"
    end

    ranked = holdings.sort_by { |stock| -stock["weight"] }
    layout = allocation_layout(snapshot["allocation"], ranked.map { |stock| stock["weight"] })
    radius = layout.fetch("radius")
    stocks = ranked.zip(layout.fetch("slices")).map do |stock, slice|
      ticker, weight = stock.values_at("ticker", "weight")
      company = companies.fetch(ticker, {})
      color = company["color"]
      # Newly listed companies get a consistent color and an initial until
      # their logo is available. The horizontal bars all share one scale.
      item = stock.merge(
        "company" => company.fetch("name", stock["company"]),
        "color" => color || "hsl(#{Zlib.crc32(ticker) % 360} 38% 48%)",
        "mark" => color && ticker,
        "percentage" => format("%.1f%%", weight),
        "relative" => (weight.to_f / ranked.first["weight"]).round(6)
      )
      angle, sweep, x, y, row = slice.values_at("start", "sweep", "x", "y", "row")
      item["arc"] = "M0 0 L#{point_on_pie(angle, radius).join(' ')} A#{radius} #{radius} 0 " \
                    "#{sweep > Math::PI ? 1 : 0} 1 #{point_on_pie(angle + sweep, radius).join(' ')} Z"
      item["x"], item["y"], item["label_y"] = x, y, row
      item["side"] = x.negative? ? -1 : 1
      item["pin_radius"] = slice.fetch("pinRadius").round(3)
      item["line"] = leader_line(slice, item["side"], layout.fetch("lineEnd"))
      place_mark(item, angle + sweep / 2, sweep, radius) if item["mark"]
      item
    end
    { "holdings" => stocks, "radius" => radius, "height" => layout.fetch("height") }
  end

  private

  # Production gets its positions from the Worker. Run the same calculation
  # for offline snapshots and when editing the weights in a local preview.
  def allocation_layout(layout, weights)
    return layout if layout && layout.fetch("slices").map { |s| s.fetch("weight") } == weights

    output, status = Open3.capture2("node", LAYOUT_SCRIPT, JSON.generate(weights))
    raise Jekyll::Errors::FatalException, "Stock allocation layout failed" unless status.success?

    JSON.parse(output)
  end

  # Carry the exact growth factor forward. A missing year breaks the chain
  # for that series only, so no later total silently skips a period.
  def compound_returns(years, keys)
    totals = years.map(&:dup)
    keys.each do |key|
      growth = 1
      totals.each do |year|
        if growth && year[key]
          growth *= 1 + Rational(year[key].to_s) / 100
          year[key] = ((growth - 1) * 100).to_f
        else
          growth = year[key] = nil
        end
      end
    end
    totals
  end

  # About four intervals on a 1/2/5 scale, always including the zero line.
  def return_scale(values)
    low, high = (values + [0]).minmax
    return [0, 1, 1] if low == high

    interval = (high - low) / 4.0
    unit = 10.0**Math.log10(interval).floor
    step = [1, 2, 5, 10].find { |n| n * unit >= interval } * unit
    [(low / step).floor * step, (high / step).ceil * step, step]
  end

  # Inscribe a square mark in the sector's largest circle. Always leave
  # smaller slices clear and use the same outside labels for every stock.
  def place_mark(stock, angle, sweep, radius)
    distance = radius / (1 + Math.sin([sweep, Math::PI].min / 2))
    size = [74, (radius - distance) * 1.35].min.round
    return if size < 44

    x, y = point_on_pie(angle, stock["weight"] == 100 ? 0 : distance)
    stock["badge"] = { "x" => (x - size / 2.0).round(2), "y" => (y - size / 2.0).round(2), "size" => size }
  end

  # A straight shoulder beside each label, with a small fillet where
  # the diagonal meets it. Level leaders need no bend.
  def leader_line(slice, side, line_end)
    x, y, row, bend, shoulder = slice.values_at("x", "y", "row", "bend", "shoulder")
    path = "M#{x} #{y}"
    rise = row - y
    return "#{path} H#{side * line_end}" if rise.zero?

    path << " H#{side * shoulder}" if shoulder
    run = bend - (shoulder || x.abs)
    trim = [7 / Math.hypot(run, rise), 0.5].min
    path + " L#{side * (bend - run * trim).round(2)} #{(row - rise * trim).round(2)}" \
           " Q#{side * bend.round(2)} #{row} #{side * (bend + 7).round(2)} #{row} H#{side * line_end}"
  end

  def point_on_pie(angle, radius)
    [(Math.cos(angle) * radius).round(3), (Math.sin(angle) * radius).round(3)]
  end
end

Liquid::Template.register_filter(StockChart)
