require 'minitest/autorun'
require_relative 'stack-ci'

class StackCITest < Minitest::Test
  def setup
    workflow = File.read(File.join(__dir__, '..', 'ci.yml'))
    jobs = YAML.safe_load(workflow, aliases: true).fetch('jobs')
    @changes = jobs.fetch('changes')
    @dispatched = jobs.values.select { |job| job.key?('uses') }
    @env = @changes.fetch('steps').find { |step| step['id'] == 'stack' }.fetch('env')
    @filters = YAML.safe_load(@env.fetch('FILTERS'))
    @local = @filters.to_h { |name, _| [name, 'false'] }
    nodes = (1..3).map do |position|
      member = { 'number' => position, 'headRefOid' => "sha#{position}", 'changedFiles' => 1 }
      { 'position' => position, 'pullRequest' => member }
    end
    @stack = { 'size' => 3, 'entries' => { 'nodes' => nodes.reverse } }
    @files = {
      1 => [{ 'filename' => 'packages/react-native-worklets/android/src/a.kt' }],
      2 => [{ 'filename' => 'gone', 'previous_filename' => 'docs/docs-reanimated/.hidden/a.md' }]
    }
  end

  def test_tip_combines_all_layers_once
    @local['apple-validation'] = 'true'
    @local['android-validation'] = 'true'
    checks, = select_checks(pr(3), @stack, @filters, @local) { |n| @files.fetch(n) }
    assert_equal %w[android-validation apple-validation docs-build example-android-build-check runtime-tests-android],
                 checks.select { |_, run| run }.keys.sort
  end

  def test_intermediate_defers_every_dispatcher_check
    @local.transform_values! { 'true' }
    checks, message = select_checks(pr(2), @stack, @filters, @local)
    assert_equal @filters.transform_values { false }, checks
    assert_includes message, 'full-ci-override'
  end

  def test_tip_and_override_inherit_every_dispatcher_check
    @files[1] = [{ 'filename' => '.github/workflows/ci.yml' }]
    [pr(3), pr(2, 'full-ci-override')].each do |request|
      checks, = select_checks(request, @stack, @filters, @local) { |n| @files.fetch(n) }
      assert_equal @filters.transform_values { true }, checks
    end
  end

  def test_override_includes_ancestors_but_no_later_layers
    @local['example-ios-build-check'] = 'true'
    @files.delete(2)
    checks, = select_checks(pr(2, 'Full-CI-Override'), @stack, @filters, @local) { |n| @files.fetch(n) }
    assert checks.fetch('example-ios-build-check')
    assert checks.fetch('android-validation')
    refute checks.fetch('docs-build')
  end

  def test_reverted_paths_still_count
    @files[2] = @files.fetch(1)
    checks, = select_checks(pr(3), @stack, @filters, @local) { |n| @files.fetch(n) }
    assert checks.fetch('android-validation')
  end

  def test_tip_exceeding_github_file_limit_fails_the_gate
    @stack['entries']['nodes'].first['pullRequest']['changedFiles'] = 3001
    assert_raises(RuntimeError) { select_checks(pr(3), @stack, @filters, @local) { |n| @files.fetch(n) } }
  end

  def test_incomplete_or_stale_data_fails_the_gate
    assert_raises(RuntimeError) { select_checks(pr(3), @stack, @filters, @local) { [] } }
    assert_raises(RuntimeError) { select_checks(pr(2).merge('head' => { 'sha' => 'old' }), @stack, @filters, @local) }
    @stack['size'] = 4
    assert_raises(RuntimeError) { select_checks(pr(1), @stack, @filters, @local) }
  end

  def test_every_dispatched_job_uses_a_stack_aware_filter
    @dispatched.each do |job|
      name = job.fetch('if')[/needs\.changes\.outputs\.([\w-]+)/, 1]
      assert @filters.key?(name), job.fetch('uses')
      expression = @changes.fetch('outputs').fetch(name)
      assert_includes expression, "steps.stack.outputs.#{name} || steps.filter.outputs.#{name}"
    end
  end

  def pr(number, label = 'other')
    { 'number' => number, 'labels' => [{ 'name' => label }], 'head' => { 'sha' => "sha#{number}" } }
  end
end
