# Shows the Commander mascot running in from the bottom-right corner with a message.
# Text arrives through environment variables so it is never interpreted as code.
# Keep this file ASCII only (Windows PowerShell 5.1 reads it as ANSI).
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

$title = $env:CMDR_TITLE
$message = $env:CMDR_MESSAGE
$kind = $env:CMDR_KIND
$url = $env:CMDR_URL

[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent" Topmost="True"
        ShowInTaskbar="False" ShowActivated="False" Width="440" Height="170" Cursor="Hand">
  <Grid x:Name="Scene">
    <Grid.RenderTransform><TranslateTransform x:Name="Slide" X="460"/></Grid.RenderTransform>
    <Border Margin="8,20,132,34" Background="#FF1D1D1A" CornerRadius="18" Padding="16,12" VerticalAlignment="Bottom">
      <StackPanel>
        <TextBlock x:Name="Tag" Foreground="#FFF26A3D" FontSize="11" FontWeight="Bold" FontFamily="Segoe UI"/>
        <TextBlock x:Name="Title" Foreground="White" FontSize="15" FontWeight="SemiBold" FontFamily="Segoe UI" TextTrimming="CharacterEllipsis" Margin="0,2,0,2"/>
        <TextBlock x:Name="Message" Foreground="#FFB9B9B2" FontSize="12" FontFamily="Segoe UI" TextWrapping="Wrap" MaxHeight="48" TextTrimming="CharacterEllipsis"/>
      </StackPanel>
    </Border>
    <Canvas Width="120" Height="140" HorizontalAlignment="Right" VerticalAlignment="Bottom" Margin="0,0,10,6">
      <Canvas.RenderTransform><TranslateTransform x:Name="Hop" Y="0"/></Canvas.RenderTransform>
      <Line X1="60" Y1="30" X2="60" Y2="10" Stroke="#FF1D1D1A" StrokeThickness="4"/>
      <Ellipse Canvas.Left="53" Canvas.Top="2" Width="14" Height="14" Fill="#FFF26A3D"/>
      <Rectangle x:Name="LegL" Canvas.Left="38" Canvas.Top="108" Width="12" Height="26" RadiusX="6" RadiusY="6" Fill="#FF1D1D1A" RenderTransformOrigin="0.5,0">
        <Rectangle.RenderTransform><RotateTransform Angle="0"/></Rectangle.RenderTransform>
      </Rectangle>
      <Rectangle x:Name="LegR" Canvas.Left="70" Canvas.Top="108" Width="12" Height="26" RadiusX="6" RadiusY="6" Fill="#FF1D1D1A" RenderTransformOrigin="0.5,0">
        <Rectangle.RenderTransform><RotateTransform Angle="0"/></Rectangle.RenderTransform>
      </Rectangle>
      <Rectangle x:Name="Arm" Canvas.Left="6" Canvas.Top="62" Width="26" Height="11" RadiusX="5" RadiusY="5" Fill="#FF1D1D1A" RenderTransformOrigin="1,0.5">
        <Rectangle.RenderTransform><RotateTransform Angle="0"/></Rectangle.RenderTransform>
      </Rectangle>
      <Rectangle Canvas.Left="20" Canvas.Top="28" Width="80" Height="86" RadiusX="32" RadiusY="32" Fill="#FFF26A3D"/>
      <Ellipse Canvas.Left="37" Canvas.Top="45" Width="46" Height="46" Fill="White"/>
      <Ellipse Canvas.Left="45" Canvas.Top="58" Width="22" Height="22" Fill="#FF1D1D1A"/>
      <Ellipse Canvas.Left="50" Canvas.Top="62" Width="7" Height="7" Fill="White"/>
    </Canvas>
  </Grid>
</Window>
'@

$window = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $xaml))
$window.FindName('Tag').Text = $(if ($kind -eq 'needs-you') { 'NEEDS YOU' } else { 'FINISHED' })
$window.FindName('Title').Text = $title
$window.FindName('Message').Text = $message

$area = [System.Windows.SystemParameters]::WorkArea
$window.Left = $area.Right - $window.Width
$window.Top = $area.Bottom - $window.Height

function New-Anim($from, $to, $ms, $forever) {
    $a = New-Object System.Windows.Media.Animation.DoubleAnimation($from, $to, [System.Windows.Duration][TimeSpan]::FromMilliseconds($ms))
    if ($forever) {
        $a.AutoReverse = $true
        $a.RepeatBehavior = New-Object System.Windows.Media.Animation.RepeatBehavior($forever)
    }
    return $a
}

$window.Add_ContentRendered({
    $slide = $window.FindName('Slide')
    $in = New-Anim 460 0 1100 $null
    $ease = New-Object System.Windows.Media.Animation.CubicEase
    $ease.EasingMode = 'EaseOut'
    $in.EasingFunction = $ease
    $slide.BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, $in)

    $steps = [double]5
    $window.FindName('Hop').BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, (New-Anim 0 -9 120 $steps))
    $angle = [System.Windows.Media.RotateTransform]::AngleProperty
    $window.FindName('LegL').RenderTransform.BeginAnimation($angle, (New-Anim -35 35 120 $steps))
    $window.FindName('LegR').RenderTransform.BeginAnimation($angle, (New-Anim 35 -35 120 $steps))
    $wave = New-Anim 5 50 260 ([double]8)
    $wave.BeginTime = [TimeSpan]::FromMilliseconds(1200)
    $window.FindName('Arm').RenderTransform.BeginAnimation($angle, $wave)

    if ($env:CMDR_SOUND -eq '1') {
        if ($kind -eq 'needs-you') { [System.Media.SystemSounds]::Exclamation.Play() }
        else { [System.Media.SystemSounds]::Asterisk.Play() }
    }
})

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromSeconds($(if ($kind -eq 'needs-you') { 20 } else { 9 }))
$timer.Add_Tick({ $timer.Stop(); $window.Close() })
$timer.Start()

# Left click opens the dashboard; right click only dismisses.
$window.Add_MouseLeftButtonUp({
    if ($url -like 'http://127.0.0.1:*') { Start-Process $url }
    $window.Close()
})
$window.Add_MouseRightButtonUp({ $window.Close() })

[void]$window.ShowDialog()
