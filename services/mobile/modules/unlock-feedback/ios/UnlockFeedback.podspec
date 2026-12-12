Pod::Spec.new do |spec|
  spec.name = 'UnlockFeedback'
  spec.version = '1.0.0'
  spec.summary = 'Haptic feedback for the LockerReserve unlock control.'
  spec.homepage = 'https://github.com/Bradleyh212/locker-reserve'
  spec.license = { :type => 'MIT' }
  spec.author = 'LockerReserve'
  spec.source = { :git => 'https://github.com/Bradleyh212/locker-reserve.git' }
  spec.platform = :ios, '16.4'
  spec.static_framework = true
  spec.source_files = '*.swift'
  spec.dependency 'ExpoModulesCore'
end
