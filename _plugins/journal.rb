# frozen_string_literal: true

require "date"

# Capture the Markdown once, before Jekyll renders any individual collection
# document. Only published notes can change the home excerpt or the feed.
Jekyll::Hooks.register :site, :post_read do |site|
  notes = site.collections.fetch("journal").docs.filter_map do |doc|
    date = doc.date.to_date
    next if date > site.time.to_date || doc.data["published"] == false

    month = date.strftime("%Y-%m")
    unless doc.basename_without_ext == month && !doc.content.strip.empty?
      raise Jekyll::Errors::FatalException, "Expected a non-empty journal note at _journal/#{month}.md"
    end
    doc.data.merge("date" => date, "month" => month, "text" => doc.content.strip,
                   "lead" => doc.content.strip.split(/\n\s*\n/, 2).first)
  end
  notes.sort_by! { |note| note.fetch("month") }.reverse!
  if notes.empty? || notes.uniq { |note| note["month"] }.length != notes.length
    raise Jekyll::Errors::FatalException, "Publish at least one journal note and only one per month"
  end
  site.data["journal"] = notes

  site.pages.each do |page|
    next unless ["/", "/now/"].include?(page.url)

    page.data["last_modified_at"] = [page.data["last_modified_at"], notes.first["date"]].compact.map(&:to_s).max
  end
end
